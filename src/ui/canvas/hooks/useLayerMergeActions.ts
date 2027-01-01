import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
/**
 * Native layer-stack actions and the human-only photographic review entry.
 *
 * The immediate photographic runner retains its menu behavior. The reviewed
 * entry consumes weak ownership before loading the same kernels, checks the
 * entire explicit selection and confirms only an exact native commit witness.
 * Resource upload uncertainty never grants retry or compensating Undo.
 *
 * CanvasView supplies LayerMergeActionsPorts; importing that coordinator here
 * would cycle the eager graph. The optional work-admission port is mandatory
 * for reviewed work and does not gate the existing immediate actions.
 *
 * commitCropRef is declared and assigned in hooks/useCanvasInteraction;
 * manualDocumentGeometryHistory.test.ts pins that assignment there.
 * See GIMP_ALGORITHMS.md §8 for the unchanged photographic pixel contract.
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type SetStateAction } from 'react';

import { aiMadeIn } from '@/lib/layer/aiMade';
import type { LayerPhotographicMergeActions, LayerPhotographicMergeBinding, LayerPhotographicMergeOutcome, LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { layerMergeDownLockReason, mergedNameFor, mergeDownDone, mergeDownMayLookDifferent, withCutOffNote, withLooksDifferentNote } from '@/lib/layer/layerMerge';
import { layerMergeSetDone, layerMergeSetMeta, layersWithStamp, unlockedCopy, layersAfterMergeSet, type LayerMergeSetKind } from '@/lib/layer/layerMergeSet';
import { registerCommandBottomEvictionResources, type HistoryState } from '@/state/history';

import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { workingRoomBytes } from '@/lib/platform/workingRoom';
import { estimateMultiLayerMergeBytes, multiLayerMergeActionMeta, multiLayerMergeMemoryBlocked, MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, multiLayerMergeSummary, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { stampVisibleSummary } from '@/lib/stampVisible';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, isDefaultBlendIf } from '@/model/Layer';
import { layerCanBeClippingBase } from '@/model/LayerClipping';
import type { RectShape } from '@/model/Selection';
import { commandPublishedForWitness, hasLiveRasterGesture, normalizeLayerOperationIds, rollBackLiveRasterGesture, useEditorStore, type CompletedDocumentResourceCommandOptions, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { ShowNotification } from '@/lib/platform/notifications';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { uploadMergedPixels } from '@/ui/canvas/keptPixelBounds';
import { looksDifferent } from '@/ui/canvas/looksDifferent';
import type { MultiLayerMergeWorkerHost } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';
import { joinPastEdges, mergeRoomPastEdges, type JoinedMerge, type MergeRoom } from './mergePastEdges';
import { countAsWork } from './saveAfterWork';

const ASYNC_LAYER_MERGE_MIN_PIXELS = 4_000_000;

function withExactMergeReadback<T>(compositor: Compositor, fn: () => T): T {
  return typeof compositor.withExactSpatialOps === 'function'
    ? compositor.withExactSpatialOps(fn)
    : fn();
}

/** The longest edge a photo too large to read at once is compared at. */
const MERGE_COMPARE_EDGE = 2000;

/** Whether two documents composite to visibly different pixels. */
function compositesDiffer(compositor: Compositor, before: EditorDocument, after: EditorDocument): boolean {
  const large = before.width * before.height > ASYNC_LAYER_MERGE_MIN_PIXELS;
  const read = (target: EditorDocument) => {
    compositor.invalidate();
    return Uint8Array.from(withExactMergeReadback(compositor, () => (large
      ? compositor.captureCompositeSample(target, MERGE_COMPARE_EDGE)
      : compositor.readCompositePixelsSrgb(target))).data);
  };
  const [first, second] = [read(before), read(after)];
  return looksDifferent(first, second);
}

/** Whether effects or styles are merged into pixels: what they do may go by their place, so the photo is compared. */
function bakesEffects({ layers }: EditorDocument): boolean {
  return layers.some(({ effects, styles }) => effects.some(({ enabled }) => enabled) || styles.some(({ enabled }) => enabled));
}

export function undoUploadedLayerResource(compositor: Compositor | null, layerId: string): void {
  if (!compositor) {
    return;
  }
  if (typeof compositor.disposeLayerResource === 'function') {
    compositor.disposeLayerResource(layerId);
  }
  compositor.invalidate();
}

function registerRetiredMergeSourceResources(
  witness: DocumentCommitWitness | null,
  retiredLayerIds: readonly string[],
  compositorRef: MutableRefObject<Compositor | null>,
): void {
  const command = commandPublishedForWitness(witness);
  if (!command || retiredLayerIds.length === 0) {
    return;
  }
  registerCommandBottomEvictionResources(command, retiredLayerIds, (layerId) => {
    // Never dispose a layer that is present in the live document.
    if (useEditorStore.getState().document?.layers.some((layer) => layer.id === layerId)) {
      return;
    }
    const compositor = compositorRef.current;
    if (compositor && typeof compositor.disposeLayerResource === 'function') {
      compositor.disposeLayerResource(layerId);
    }
  });
}

/** Everything the moved bodies read from `CanvasView`'s closure. */
export interface LayerMergeActionsPorts {
  /** Declared and assigned in `useCanvasInteraction`; the crop commit is that hook's. */
  readonly commitCropRef: MutableRefObject<((rect: RectShape) => void) | null>;
  readonly commitCompletedDocumentResourceCommand: (
    label: string,
    before: EditorDocument,
    after: EditorDocument,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedDocumentResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly deferHeavyWork: (label: string, work: () => void | Promise<void>) => Promise<void>;
  /** Optional busy-label and cancel hooks for long 24 MP worker merges. */
  readonly setBusyLabel?: (label: string | null) => void;
  readonly setCancellableBusyWork?: (next: SetStateAction<{ cancel: () => void; label: string; owner: object } | null>) => void;
  /** Optional merge worker host override for tests; production constructs one lazily on first use. */
  readonly multiLayerMergeWorkerHost?: MultiLayerMergeWorkerHost | null;
  /** Human-only live work admission; execution includes this runner's one deferred entry. */
  readonly reviewedWorkIsAvailable?: (phase: 'review' | 'execution') => boolean;
  readonly showToast: ShowNotification;
}

export interface LayerMergeActions extends LayerPhotographicMergeActions {
  readonly cropToSelection: () => void;
  readonly flattenImage: () => void;
  readonly stampVisible: () => void;
  readonly mergeDown: () => void;
  readonly mergeLayers: (kind: LayerMergeSetKind) => void;
  readonly runMultiLayerMerge: (kind: MultiLayerMergeKind) => Promise<void>;
}

export type MergeState = ReturnType<typeof useEditorStore.getState>;
export interface ReviewedMergeOwner {
  readonly document: WeakRef<EditorDocument>;
  readonly history: WeakRef<HistoryState>;
  readonly bridge: WeakRef<object>;
  readonly compositor: WeakRef<Compositor>;
  readonly compositorMethods: readonly WeakRef<object>[];
  readonly epoch: number;
  readonly revision: number;
  readonly selection: WeakRef<string[]>;
  readonly ids: readonly string[];
  readonly activeId: string | null;
  readonly editKind: NonNullable<MergeState['activeEditTarget']>['kind'] | null;
  readonly editId: string | null;
  readonly effectId: string | null;
  readonly tool: MergeState['activeTool'];
  readonly experience: MergeState['experienceMode'];
  readonly essential: MergeState['activeEssentialPanel'];
  readonly collapsed: boolean;
  readonly maxDepth: number;
  readonly maxMemoryBytes: number;
  readonly methods: readonly WeakRef<object>[];
  readonly commit: WeakRef<LayerMergeActionsPorts['commitCompletedDocumentResourceCommand']>;
  readonly defer: WeakRef<LayerMergeActionsPorts['deferHeavyWork']>;
  readonly work: WeakRef<NonNullable<LayerMergeActionsPorts['reviewedWorkIsAvailable']>>;
}
export const COMPOSITOR_MERGE_METHODS = ['invalidate', 'readCompositePixelsSrgb', 'uploadPixelsToLayer', 'disposeLayerResource', 'isContextLost'] as const;
const MERGE_METHODS = ['commitCompletedDocumentResourceCommand', 'assertDocumentTransitionIdle', 'assertDocumentMutationAuthority'] as const;
const reviewedMergeOwners = new WeakMap<LayerPhotographicMergeBinding, ReviewedMergeOwner>();
function mergeEnvironment(state: MergeState): boolean {
  return !state.hubOpen && !state.zenMode && state.showPanels && !state.quickMaskActive
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget && !state.compareEffectsEnabled
    && !state.compareEffectsPeek && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine;
}
export function mergeContext(owner: ReviewedMergeOwner, state: MergeState): boolean {
  return mergeEnvironment(state) && state.documentReplacementEpoch === owner.epoch
    && state.resourceBridge === owner.bridge.deref() && state.activeTool === owner.tool
    && state.experienceMode === owner.experience && state.activeEssentialPanel === owner.essential
    && state.collapsedPanels.layers === owner.collapsed
    && state.history.maxDepth === owner.maxDepth && state.history.maxMemoryBytes === owner.maxMemoryBytes
    && MERGE_METHODS.every((name, index) => state[name] === owner.methods[index]?.deref());
}
export function mergeOwnerCurrent(owner: ReviewedMergeOwner, state: MergeState, compositor: Compositor | null): boolean {
  return state.document !== null && mergeContext(owner, state) && state.document === owner.document.deref()
    && state.document?.revision === owner.revision && state.history === owner.history.deref()
    && state.selectedLayerIds === owner.selection.deref() && owner.ids.length === state.selectedLayerIds.length
    && owner.ids.every((id, index) => id === state.selectedLayerIds[index])
    && state.activeLayerId === owner.activeId && state.document.activeLayerId === owner.activeId
    && (state.activeEditTarget?.kind ?? null) === owner.editKind && (state.activeEditTarget?.layerId ?? null) === owner.editId
    && state.selectedEffectId === owner.effectId && compositor !== null && compositor === owner.compositor.deref()
    && COMPOSITOR_MERGE_METHODS.every((name, index) => compositor[name] === owner.compositorMethods[index]?.deref())
    && !compositor.isContextLost();
}
function reviewedMergePreflight(document: EditorDocument, ids: readonly string[], kind: MultiLayerMergeKind):
  | { readonly summary: NonNullable<ReturnType<typeof multiLayerMergeSummary>>; readonly reason: null }
  | { readonly summary: null; readonly reason: 'selection' | 'memory' } {
  const normalized = normalizeLayerOperationIds(document, ids, 'property');
  const summary = multiLayerMergeSummary(document, normalized, kind);
  if (normalized.length !== ids.length || normalized.some((id, index) => id !== ids[index])
    || !summary || summary.layerIds.length !== ids.length || ids.some((id) => !summary.layerIds.includes(id))) {
    return { summary: null, reason: 'selection' };
  }
  return multiLayerMergeMemoryBlocked(kind, summary.layerIds.length, document.width, document.height, workingRoomBytes(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES))
    ? { summary: null, reason: 'memory' } : { summary, reason: null };
}

export interface MultiLayerMergeHostRefs {
  readonly workerHostRef: MutableRefObject<MultiLayerMergeWorkerHost | null>;
  readonly injectedWorkerHostRef: MutableRefObject<MultiLayerMergeWorkerHost | null | undefined>;
  readonly closedRef: MutableRefObject<boolean>;
  readonly mergeActiveRef: MutableRefObject<boolean>;
}


export function useLayerMergeActions(ports: LayerMergeActionsPorts): LayerMergeActions {
  const {
    commitCompletedDocumentResourceCommand,
    commitCropRef,
    compositorRef,
    deferHeavyWork,
    multiLayerMergeWorkerHost,
    setBusyLabel,
    setCancellableBusyWork,
    showToast,
    reviewedWorkIsAvailable,
  } = ports;

  const workerHostRef = useRef<MultiLayerMergeWorkerHost | null>(null);
  const injectedWorkerHostRef = useRef<MultiLayerMergeWorkerHost | null | undefined>(multiLayerMergeWorkerHost);
  injectedWorkerHostRef.current = multiLayerMergeWorkerHost;
  const closedRef = useRef(false);
  const mergeActiveRef = useRef(false);
  const activeReadControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    closedRef.current = false;
    const controllers = activeReadControllersRef.current;
    return () => {
      closedRef.current = true;
      mergeActiveRef.current = false;
      for (const controller of controllers) {
        controller.abort();
      }
      controllers.clear();
      const owned = workerHostRef.current;
      workerHostRef.current = null;
      if (owned) {
        owned.dispose();
      } else if (injectedWorkerHostRef.current?.busy) {
        injectedWorkerHostRef.current.cancel('The multi-layer merge was canceled because the editor view closed.');
      }
    };
  }, []);

  const runLayerMergeReadback = useCallback((
    busyLabel: string,
    beforeDocument: EditorDocument,
    beforeEpoch: number,
    compositor: Compositor,
    readTarget: EditorDocument,
    commitWithPixels: (pixels: ReadbackPixels, joined: JoinedMerge) => void,
    /** Where what lies outside the photo is drawn too. */
    room: MergeRoom | null = null,
  ) => {
    const commit = (inside: ReadbackPixels, around: ReadbackPixels | null) => {
      const joined = joinPastEdges(inside, around, room);
      commitWithPixels(joined.pixels, joined);
    };
    const readRoom = (): ReadbackPixels | null => {
      if (!room) return null;
      try {
        return withExactMergeReadback(compositor, () => readPixelOnlyDocumentOutput('flatten', room.document, (target) => compositor.readCompositePixelsSrgb(target)));
      } catch {
        // Too large after all: the merge goes on with the photo's own area, and says so.
        return null;
      }
    };
    // The readback below would bake a stroke still in progress into the merged pixels.
    rollBackLiveRasterGesture();
    const { height, width } = room?.document ?? beforeDocument;
    if (width * height <= ASYNC_LAYER_MERGE_MIN_PIXELS) {
      compositor.invalidate();
      let pixels: ReadbackPixels;
      try {
        pixels = withExactMergeReadback(compositor, () =>
          readPixelOnlyDocumentOutput('flatten', readTarget, (target) => compositor.readCompositePixelsSrgb(target)),
        );
      } catch {
        showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
        return;
      }
      commit(pixels, readRoom());
      return;
    }

    const isCurrent = (): boolean => {
      const live = useEditorStore.getState();
      return !closedRef.current
        && compositorRef.current === compositor
        && compositor.isContextLost?.() !== true
        && live.documentReplacementEpoch === beforeEpoch
        && live.document === beforeDocument
        && live.document.id === beforeDocument.id
        && live.document.revision === beforeDocument.revision;
    };

    void deferHeavyWork(busyLabel, async () => {
      if (!isCurrent()) {
        return;
      }
      const controller = new AbortController();
      activeReadControllersRef.current.add(controller);
      const unsubscribe = useEditorStore.subscribe(() => {
        if (!isCurrent()) {
          controller.abort();
        }
      });
      try {
        compositor.invalidate();
        const pixels = typeof compositor.readCompositePixelsSrgbAsync === 'function'
          ? await readPixelOnlyDocumentOutput('flatten', readTarget, (target) =>
              compositor.readCompositePixelsSrgbAsync(target, controller.signal, { exactSpatialOps: true }),
            )
          : withExactMergeReadback(compositor, () =>
              readPixelOnlyDocumentOutput('flatten', readTarget, (target) =>
                compositor.readCompositePixelsSrgb(target),
              ),
            );
        const around = !room || !pixels || controller.signal.aborted ? null
          : typeof compositor.readCompositePixelsSrgbAsync === 'function'
            ? await readPixelOnlyDocumentOutput('flatten', room.document, (target) =>
                compositor.readCompositePixelsSrgbAsync(target, controller.signal, { exactSpatialOps: true }),
              ).catch(() => null)
            : readRoom();
        unsubscribe();
        if (controller.signal.aborted || !isCurrent()) {
          return;
        }
        if (!pixels) {
          showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
          return;
        }
        if (hasLiveRasterGesture()) {
          // A stroke begun while the read was in flight may be in these pixels or not: the read samples
          // the layer after a yield. The merge the person asked for stands, so the stroke goes (they are
          // told) and the pixels are read again, at once, from layers History owns.
          rollBackLiveRasterGesture('arrival');
          compositor.invalidate();
          commit(withExactMergeReadback(compositor, () =>
            readPixelOnlyDocumentOutput('flatten', readTarget, (target) => compositor.readCompositePixelsSrgb(target)),
          ), readRoom());
          return;
        }
        commit(pixels, around);
      } catch {
        if (!closedRef.current) {
          showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
        }
      } finally {
        unsubscribe();
        activeReadControllersRef.current.delete(controller);
      }
    });
  }, [compositorRef, deferHeavyWork, showToast]);

  const cropToSelection = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const bounds = currentDocument?.selection?.bounds;

    if (!currentDocument || !bounds) {
      showToast('No active selection to crop.', 'refused');
      return;
    }

    commitCropRef.current?.({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
  }, [commitCropRef, showToast]);

  const flattenImage = useCallback(() => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument) {
      return;
    }

    runLayerMergeReadback(
      'Flattening image',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      currentDocument,
      (pixels) => {
        const layer = createRasterLayer({
          name: 'Background',
          width: currentDocument.width,
          height: currentDocument.height,
          aiMade: aiMadeIn(currentDocument),
        });
        uploadMergedPixels(compositor, layer.id, pixels);
        const after = replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id);

        const witness = commitCompletedDocumentResourceCommand(
          'Flatten image',
          currentDocument,
          after,
          () => { if (compositorRef.current) uploadMergedPixels(compositorRef.current, layer.id, pixels); },
          () => undoUploadedLayerResource(compositorRef.current, layer.id),
          undefined,
          pixels.data.byteLength,
        );
        registerRetiredMergeSourceResources(
          witness,
          currentDocument.layers.filter((existing) => existing.id !== layer.id).map((existing) => existing.id),
          compositorRef,
        );
        const hidden = currentDocument.layers.filter((existing) => !existing.visible).length;
        showDocumentEditSuccess(showToast, 'Image flattened' + (hidden === 0 ? '' : '. ' + countNoun(hidden, 'hidden layer') + (hidden === 1 ? ' was' : ' were') + ' left out.'), witness);
      },
    );
  }, [commitCompletedDocumentResourceCommand, compositorRef, runLayerMergeReadback, showToast]);

  const stampVisible = useCallback(() => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument) {
      return;
    }

    const summary = stampVisibleSummary(currentDocument);

    if (!summary) {
      showToast('Show at least one layer before stamping visible.', 'refused');
      return;
    }

    runLayerMergeReadback(
      'Stamping visible',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      currentDocument,
      (pixels) => {
        const layer = createRasterLayer({
          name: summary.layerName,
          width: currentDocument.width,
          height: currentDocument.height,
          aiMade: aiMadeIn(currentDocument),
        });
        uploadMergedPixels(compositor, layer.id, pixels);

        const afterLayers = [...currentDocument.layers];
        afterLayers.splice(summary.insertIndex, 0, layer);
        const after = replaceLayers(currentDocument, afterLayers, layer.id);

        const witness = commitCompletedDocumentResourceCommand(
          'Stamp visible',
          currentDocument,
          after,
          () => { if (compositorRef.current) uploadMergedPixels(compositorRef.current, layer.id, pixels); },
          () => undoUploadedLayerResource(compositorRef.current, layer.id),
          undefined,
          pixels.data.byteLength,
        );
        showDocumentEditSuccess(showToast, 'Stamped visible composite', witness);
      },
    );
  }, [commitCompletedDocumentResourceCommand, compositorRef, runLayerMergeReadback, showToast]);

  const mergeDown = useCallback(() => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument?.activeLayerId) {
      return;
    }

    const activeIndex = currentDocument.layers.findIndex((layer) => layer.id === currentDocument.activeLayerId);
    const active = currentDocument.layers[activeIndex] ?? null;
    const lowerIndex = active
      ? currentDocument.layers
          .slice(0, activeIndex)
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .find((entry) => entry.layer.parentId === active.parentId)?.index ?? -1
      : -1;
    const lower = lowerIndex >= 0 ? currentDocument.layers[lowerIndex] ?? null : null;

    if (!active || !lower || active.type === 'group' || lower.type === 'group') {
      showToast('Merge Down needs a pixel or adjustment layer, with a layer below it that is not a group.', 'refused');
      return;
    }

    const lockReason = layerMergeDownLockReason(currentDocument, lower);

    if (lockReason) {
      showToast(lockReason + ' to merge down.', 'refused');
      return;
    }

    compositor.invalidate();
    // Compositor traverses `parentId === null` roots first, so grouped siblings
    // must be re-rooted for isolated readback. Only keep `active` clipped to
    // `lower` when `lower` is actually `active`'s clipping base; two siblings
    // clipped to a base below both must composite freely before the merged
    // layer re-attaches to that base via `clipToBelow: lower.clipToBelow`.
    const activeClipsToLower = active.clipToBelow && !lower.clipToBelow && layerCanBeClippingBase(lower);
    const lowerDraws = lower.visible && lower.opacity > 0;
    const activeDraws = active.visible && active.opacity > 0;
    const lowerHasBackdropBlend = lower.blendMode !== 'normal' || !isDefaultBlendIf(lower.blendIf);
    // When one layer's outer blend mode, opacity, and Blend If sit outside the
    // merged pair (clipping base, sole visible source, or non-normal layer
    // beneath an adjustment), strip them during readback over transparent and
    // preserve them on `mergedLayer` so they still apply against the real
    // backdrop and remaining clipped siblings keep full base alpha.
    const inheritFromLower =
      (activeClipsToLower && lower.visible)
      || (
        !activeClipsToLower
        && lowerDraws
        && layerCanBeClippingBase(lower)
        && (!activeDraws || (active.type === 'adjustment' && lowerHasBackdropBlend))
      );
    const inheritFromActive =
      !activeClipsToLower && !lowerDraws && activeDraws && layerCanBeClippingBase(active);
    const inheritedLayer = inheritFromLower ? lower : inheritFromActive ? active : null;
    const previewLower = {
      ...lower,
      parentId: null,
      clipToBelow: false,
      ...(inheritFromLower
        ? { blendMode: 'normal' as const, opacity: 1, ...(lower.blendIf ? { blendIf: undefined } : {}) }
        : {}),
      adjustmentScope: lower.type === 'adjustment' ? ('backdrop' as const) : lower.adjustmentScope,
    };
    const previewActive = {
      ...active,
      parentId: null,
      clipToBelow: activeClipsToLower,
      ...(inheritFromActive
        ? { blendMode: 'normal' as const, opacity: 1, ...(active.blendIf ? { blendIf: undefined } : {}) }
        : {}),
      adjustmentScope: active.type === 'adjustment'
        ? (activeClipsToLower ? ('clipping-base' as const) : ('backdrop' as const))
        : active.adjustmentScope,
    };
    const previewDocument = {
      ...currentDocument,
      layers: [previewLower, previewActive],
      activeLayerId: active.id,
      selection: null,
      revision: currentDocument.revision + 1000003,
    };
    const past = mergeRoomPastEdges(previewDocument, currentDocument, currentState.history, compositor);
    runLayerMergeReadback(
      'Merging layer down',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      previewDocument,
      (pixels, { cutOff, x, y }) => {
        const { height, width } = pixels;
        const mergedLayer = createRasterLayer({
          name: mergedNameFor(lower.name),
          width,
          height,
          offset: { x, y },
          parentId: lower.parentId,
          clipToBelow: lower.clipToBelow,
          aiMade: aiMadeIn(previewDocument),
          ...(inheritedLayer
            ? {
                blendMode: inheritedLayer.blendMode === 'pass-through' ? 'normal' : inheritedLayer.blendMode,
                opacity: inheritedLayer.opacity,
                blendIf: inheritedLayer.blendIf,
              }
            : {}),
        });
        uploadMergedPixels(compositor, mergedLayer.id, pixels);

        const afterLayers = currentDocument.layers.filter((_, index) => index !== lowerIndex && index !== activeIndex);
        afterLayers.splice(lowerIndex, 0, mergedLayer);
        const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);
        const foreseen = mergeDownMayLookDifferent(currentDocument, active, lower);
        const differs = (foreseen || (!cutOff && bakesEffects(previewDocument))) && compositesDiffer(compositor, currentDocument, after);
        const liveSelected = useEditorStore.getState().selectedLayerIds;
        const selectedLayerIdsAfter = [
          ...liveSelected.filter((layerId) => layerId !== active.id && layerId !== lower.id),
          mergedLayer.id,
        ];

        const witness = commitCompletedDocumentResourceCommand(
          'Merge down',
          currentDocument,
          after,
          () => { if (compositorRef.current) uploadMergedPixels(compositorRef.current, mergedLayer.id, pixels); },
          () => undoUploadedLayerResource(compositorRef.current, mergedLayer.id),
          undefined,
          pixels.data.byteLength,
          { selectedLayerIdsAfter },
        );
        registerRetiredMergeSourceResources(
          witness,
          [lower.id, active.id].filter((id) => id !== mergedLayer.id),
          compositorRef,
        );
        showDocumentEditSuccess(showToast, withLooksDifferentNote(withCutOffNote(mergeDownDone(active, lower, foreseen && differs), cutOff), !foreseen && differs), witness);
      },
      past,
    );
  }, [commitCompletedDocumentResourceCommand, compositorRef, runLayerMergeReadback, showToast]);

  /** Merge Layers, Merge Group and Merge Visible: one layer in place of a set, in one History step. */
  const mergeLayers = useCallback((kind: LayerMergeSetKind, keep = false) => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;
    if (!compositor || !currentDocument) return;

    const roots = normalizeLayerOperationIds(currentDocument, currentState.selectedLayerIds, 'structural');
    // A stamp takes nothing away, so a lock is no reason against it.
    const { disabledReason, label: mergeLabel, plan } = layerMergeSetMeta(keep ? unlockedCopy(currentDocument) : currentDocument, kind, roots);
    const label = keep ? 'Stamp Selected Layers' : mergeLabel;
    if (!plan) {
      showToast((disabledReason ?? 'Select two or more layers first') + '.', 'refused');
      return;
    }

    // A stamp shows what is on the photo now, and the layers it was made from stay.
    const past = keep ? null : mergeRoomPastEdges(plan.readTarget, currentDocument, currentState.history, compositor);
    runLayerMergeReadback(
      keep ? 'Stamping layers' : kind === 'visible' ? 'Merging visible layers' : 'Merging layers',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      plan.readTarget,
      (pixels, { cutOff, x, y }) => {
        const { height, width } = pixels;
        const layer = createRasterLayer({ ...plan.merged, ...(keep ? { name: plan.merged.name.replace(/ merged$/, '') + ' stamped' } : {}), width, height,
          offset: { x, y },
          aiMade: aiMadeIn(plan.readTarget) });
        uploadMergedPixels(compositor, layer.id, pixels);
        const after = replaceLayers(currentDocument, keep ? layersWithStamp(currentDocument, roots, layer) : layersAfterMergeSet(currentDocument, plan, layer), layer.id);
        const foreseen = plan.mayLookDifferent;
        const differs = !keep && (foreseen || (!cutOff && bakesEffects(plan.readTarget))) && compositesDiffer(compositor, currentDocument, after);
        const witness = commitCompletedDocumentResourceCommand(
          label,
          currentDocument,
          after,
          () => { if (compositorRef.current) uploadMergedPixels(compositorRef.current, layer.id, pixels); },
          () => undoUploadedLayerResource(compositorRef.current, layer.id),
          undefined,
          pixels.data.byteLength,
          { selectedLayerIdsAfter: [layer.id] },
        );
        if (!keep) registerRetiredMergeSourceResources(witness, [...plan.removedIds], compositorRef);
        showDocumentEditSuccess(showToast, keep ? 'Stamped the selected layers into a new one' : withLooksDifferentNote(withCutOffNote(layerMergeSetDone(label, plan, foreseen && differs), cutOff), !foreseen && differs), witness);
      },
      past,
    );
  }, [commitCompletedDocumentResourceCommand, compositorRef, runLayerMergeReadback, showToast]);

  /**
   * Exposure Fusion / Focus Stacking over the multi-select set (GIMP_ALGORITHMS.md §8).
   *
   * The two merges differ only in how they weight their inputs, so they share this whole
   * callback: normalize the selection, read every input layer *rendered alone in document
   * space* (so offsets, rotations, masks, and effect stacks are already baked in and every
   * frame is document-sized), run the shared Laplacian-pyramid blend, and commit one new
   * raster layer above the topmost input. Source layers are never mutated or reordered.
   *
   * The pyramid algorithms are dynamically imported here on purpose: `src/lib` is reachable
   * from `CanvasView`, which is on the eager entry path, so a static import would pull
   * hundreds of lines of float-pyramid code into the hub's cold boot for a command most
   * sessions never run. `scripts/check-bundle-budget.ts` enforces that.
   */
  const runMultiLayerMerge = useCallback(async (kind: MultiLayerMergeKind): Promise<void> => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument) {
      return;
    }

    rollBackLiveRasterGesture();
    const normalizedIds = normalizeLayerOperationIds(currentDocument, currentState.selectedLayerIds, 'property');
    const summary = multiLayerMergeSummary(currentDocument, normalizedIds, kind);

    if (!summary) {
      showToast(
        multiLayerMergeActionMeta(currentDocument, normalizedIds, kind).disabledReason
          ?? 'Select 2 to 8 visible photo layers.',
        'refused',
      );
      return;
    }

    // Two fences, because the input count alone does not bound memory: every input is a
    // document-sized RGBA readback and they are all resident at once, on top of the float
    // pyramids. Refuse politely rather than letting the allocation take the tab down —
    // there is no mid-flight cancel to escape a merge that was started too big.
    const workingSetBytes = estimateMultiLayerMergeBytes(
      summary.layerIds.length,
      currentDocument.width,
      currentDocument.height,
      kind,
    );

    if (multiLayerMergeMemoryBlocked(kind, summary.layerIds.length, currentDocument.width, currentDocument.height, workingRoomBytes(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES))) {
      showToast(
        'Merging ' + countNoun(summary.layerIds.length, 'layer') + ' at '
        + dimensionText(currentDocument.width, currentDocument.height)
        + ' needs about ' + byteSizeText(workingSetBytes)
        + ' of memory. Select fewer layers or scale the image down.',
        'refused',
      );
      return;
    }

    try {
      await countAsWork(import('./layerMergeRun').then(({ executeMultiLayerMerge }) => executeMultiLayerMerge({ compositor, currentDocument, kind, summary },
        { commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, setBusyLabel, setCancellableBusyWork, showToast },
        { workerHostRef, injectedWorkerHostRef, closedRef, mergeActiveRef })));
    } catch {
      if (!closedRef.current) {
        showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
      }
    }
  }, [commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, setBusyLabel, setCancellableBusyWork, showToast]);

  const captureLayerPhotographicMerge = useCallback((): LayerPhotographicMergeBinding | null => {
    const state = useEditorStore.getState(), compositor = compositorRef.current;
    if (!reviewedWorkIsAvailable?.('review') || !state.document || !state.resourceBridge || !compositor || compositor.isContextLost() || !mergeEnvironment(state)
      || state.document.activeLayerId !== state.activeLayerId) return null;
    const owner: ReviewedMergeOwner = {
      document: new WeakRef(state.document), history: new WeakRef(state.history), bridge: new WeakRef(state.resourceBridge),
      compositor: new WeakRef(compositor), compositorMethods: COMPOSITOR_MERGE_METHODS.map((name) => new WeakRef(compositor[name])), epoch: state.documentReplacementEpoch, revision: state.document.revision,
      selection: new WeakRef(state.selectedLayerIds), ids: [...state.selectedLayerIds], activeId: state.activeLayerId,
      editKind: state.activeEditTarget?.kind ?? null, editId: state.activeEditTarget?.layerId ?? null,
      effectId: state.selectedEffectId, tool: state.activeTool, experience: state.experienceMode,
      essential: state.activeEssentialPanel, collapsed: state.collapsedPanels.layers,
      maxDepth: state.history.maxDepth, maxMemoryBytes: state.history.maxMemoryBytes,
      methods: MERGE_METHODS.map((name) => new WeakRef(state[name])),
      commit: new WeakRef(commitCompletedDocumentResourceCommand), defer: new WeakRef(deferHeavyWork), work: new WeakRef(reviewedWorkIsAvailable),
    };
    const binding: LayerPhotographicMergeBinding = {
      isCurrent: () => reviewedMergeOwners.has(binding) && reviewedWorkIsAvailable('review')
        && mergeOwnerCurrent(owner, useEditorStore.getState(), compositorRef.current),
      release: () => { reviewedMergeOwners.delete(binding); },
    };
    reviewedMergeOwners.set(binding, owner);
    return binding;
  }, [commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, reviewedWorkIsAvailable]);

  /** Reviewed admission shares the immediate runner's isolated reads, kernels and resource command. */
  const runReviewedMultiLayerMerge = useCallback(async (request: LayerPhotographicMergeRequest): Promise<LayerPhotographicMergeOutcome> => {
    const owner = reviewedMergeOwners.get(request.binding);
    if (!owner) return { kind: 'retired' };
    // Consume before any yield; the foreground callback remains a separate monotonic visit fence.
    reviewedMergeOwners.delete(request.binding);
    const current = () => mergeOwnerCurrent(owner, useEditorStore.getState(), compositorRef.current)
      && owner.commit.deref() === commitCompletedDocumentResourceCommand && owner.defer.deref() === deferHeavyWork
      && reviewedWorkIsAvailable !== undefined && owner.work.deref() === reviewedWorkIsAvailable
      && reviewedWorkIsAvailable('review') && request.isCurrent();
    try {
      if (!current()) return { kind: 'retired' };
      const initial = useEditorStore.getState();
      initial.assertDocumentTransitionIdle(); initial.assertDocumentMutationAuthority();
      if (!current()) return { kind: 'retired' };
      const preflight = reviewedMergePreflight(initial.document!, owner.ids, request.kind);
      if (preflight.reason !== null) return { kind: 'refused', reason: preflight.reason };
      // The asynchronous continuation retains detached facts and weak owners, not the source graph.
      const loaded = await import('./layerMergeRun').catch(() => null);
      if (!loaded) return current() ? { kind: 'refused', reason: 'load' } : { kind: 'retired' };
      return loaded.executeReviewedMerge(
        owner,
        request,
        preflight.summary,
        { compositorRef, commitCompletedDocumentResourceCommand, deferHeavyWork, reviewedWorkIsAvailable },
        { workerHostRef, injectedWorkerHostRef, closedRef, mergeActiveRef },
      );
    } catch { return { kind: 'refused', reason: 'unavailable' }; }
  }, [commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, reviewedWorkIsAvailable]);

  return { cropToSelection, flattenImage, mergeDown,
    mergeLayers, runMultiLayerMerge, stampVisible, captureLayerPhotographicMerge, runReviewedMultiLayerMerge };
}
