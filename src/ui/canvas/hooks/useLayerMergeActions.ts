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
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

import type { LayerPhotographicMergeActions, LayerPhotographicMergeBinding, LayerPhotographicMergeOutcome, LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { layerMergeDownLockReason } from '@/lib/layer/layerMerge';
import { layerMergeSetDone, layerMergeSetMeta, layersAfterMergeSet, type LayerMergeSetKind } from '@/lib/layer/layerMergeSet';
import { planPushCommand, registerCommandBottomEvictionResources, type HistoryState } from '@/state/history';
import { setDocumentForLayerMutation } from '@/state/layerStateHelpers';

import type { Compositor } from '@/engine/Compositor';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { byteSizeText } from '@/lib/shell/byteFormat';
import { MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, estimateMultiLayerMergeBytes, multiLayerMergeActionMeta, multiLayerMergeSummary, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { stampVisibleSummary } from '@/lib/stampVisible';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, findLayerById, isDefaultBlendIf } from '@/model/Layer';
import { layerCanBeClippingBase } from '@/model/LayerClipping';
import type { RectShape } from '@/model/Selection';
import { commandPublishedForDocument, commandPublishedForWitness, hasLiveRasterGesture, liveRasterGestureSettled, normalizeLayerOperationIds, rollBackLiveRasterGesture, useEditorStore, type CompletedDocumentResourceCommandOptions, type DocumentCommitWitness } from '@/state/editorStore';
import type { ShowNotification } from '@/lib/platform/notifications';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { MultiLayerMergeWorkerHost } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';

const ASYNC_LAYER_MERGE_MIN_PIXELS = 4_000_000;

function withExactMergeReadback<T>(compositor: Compositor, fn: () => T): T {
  return typeof compositor.withExactSpatialOps === 'function'
    ? compositor.withExactSpatialOps(fn)
    : fn();
}

/** Two 8-bit roundings, the merged pixels and then the photo made from them, move a channel this far at most. */
const MERGE_ROUNDING = 3;

/** Whether two documents composite to visibly different pixels. A photo too large to read at once is taken to differ. */
function compositesDiffer(compositor: Compositor, before: EditorDocument, after: EditorDocument): boolean {
  if (before.width * before.height > ASYNC_LAYER_MERGE_MIN_PIXELS) return true;
  const read = (target: EditorDocument) => {
    compositor.invalidate();
    return Uint8Array.from(withExactMergeReadback(compositor, () => compositor.readCompositePixelsSrgb(target)).data);
  };
  const [first, second] = [read(before), read(after)];
  return first.some((value, index) => Math.abs(value - second[index]!) > MERGE_ROUNDING);
}

function undoUploadedLayerResource(compositor: Compositor | null, layerId: string): void {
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

type MergeState = ReturnType<typeof useEditorStore.getState>;
interface ReviewedMergeOwner {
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
const COMPOSITOR_MERGE_METHODS = ['invalidate', 'readCompositePixelsSrgb', 'uploadPixelsToLayer', 'disposeLayerResource', 'isContextLost'] as const;
const MERGE_METHODS = ['commitCompletedDocumentResourceCommand', 'assertDocumentTransitionIdle', 'assertDocumentMutationAuthority'] as const;
const reviewedMergeOwners = new WeakMap<LayerPhotographicMergeBinding, ReviewedMergeOwner>();
function mergeEnvironment(state: MergeState): boolean {
  return !state.hubOpen && !state.zenMode && state.showPanels && !state.quickMaskActive
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget && !state.compareEffectsEnabled
    && !state.compareEffectsPeek && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine;
}
function mergeContext(owner: ReviewedMergeOwner, state: MergeState): boolean {
  return mergeEnvironment(state) && state.documentReplacementEpoch === owner.epoch
    && state.resourceBridge === owner.bridge.deref() && state.activeTool === owner.tool
    && state.experienceMode === owner.experience && state.activeEssentialPanel === owner.essential
    && state.collapsedPanels.layers === owner.collapsed
    && state.history.maxDepth === owner.maxDepth && state.history.maxMemoryBytes === owner.maxMemoryBytes
    && MERGE_METHODS.every((name, index) => state[name] === owner.methods[index]?.deref());
}
function mergeOwnerCurrent(owner: ReviewedMergeOwner, state: MergeState, compositor: Compositor | null): boolean {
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
function mergeHistoryMatches(before: HistoryState, after: HistoryState): boolean {
  const command = after.undoStack.at(-1);
  if (!command || after === before || command.coalesceKey || before.undoStack.includes(command) || before.redoStack.includes(command)) return false;
  const expected = planPushCommand(before, command).history;
  return Reflect.ownKeys(expected).length === Reflect.ownKeys(after).length
    && Reflect.ownKeys(expected).every((key) => Object.hasOwn(after, key)
      && (key === 'undoStack' || key === 'redoStack' || Object.is(Reflect.get(expected, key), Reflect.get(after, key))))
    && expected.undoStack.length === after.undoStack.length
    && expected.undoStack.every((entry, index) => entry === after.undoStack[index]) && after.redoStack.length === 0;
}
function mergeDocumentMatches(expected: EditorDocument, actual: EditorDocument | null): boolean {
  return actual !== null && actual !== expected && actual.revision === expected.revision + 1
    && Reflect.ownKeys(expected).length === Reflect.ownKeys(actual).length
    && Reflect.ownKeys(expected).every((key) => Object.hasOwn(actual, key)
      && (key === 'revision' || Object.is(Reflect.get(expected, key), Reflect.get(actual, key))));
}

/** Only weak native publication owners cross the deferred runner's final settlement. */
function mergeSettlementCurrent(owner: ReviewedMergeOwner, state: MergeState, witness: DocumentCommitWitness,
  compositorRef: MutableRefObject<Compositor | null>): () => boolean {
  const publication = {
    document: new WeakRef(state.document!), history: new WeakRef(state.history), selection: new WeakRef(state.selectedLayerIds),
    activeId: state.activeLayerId, editKind: state.activeEditTarget?.kind, editId: state.activeEditTarget?.layerId,
    effectId: state.selectedEffectId,
  };
  return () => {
    const live = useEditorStore.getState(), compositor = owner.compositor.deref();
    return mergeContext(owner, live) && live.document === publication.document.deref() && live.history === publication.history.deref()
      && live.selectedLayerIds === publication.selection.deref() && live.selectedLayerIds.length === 1 && live.selectedLayerIds[0] === publication.activeId
      && live.activeLayerId === publication.activeId && live.activeEditTarget?.kind === publication.editKind && live.activeEditTarget?.layerId === publication.editId
      && live.selectedEffectId === publication.effectId && compositor !== undefined && compositorRef.current === compositor && !compositor.isContextLost()
      && COMPOSITOR_MERGE_METHODS.every((name, index) => compositor[name] === owner.compositorMethods[index]?.deref())
      && commandPublishedForWitness(witness) === live.history.undoStack.at(-1)
      && commandPublishedForDocument(live.document) === commandPublishedForWitness(witness);
  };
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
  const inputBytes = summary.layerIds.length * document.width * document.height * 4;
  const workingSetBytes = estimateMultiLayerMergeBytes(summary.layerIds.length, document.width, document.height);
  return inputBytes > MAX_RGBA8_BUFFER_BYTES || workingSetBytes > MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES
    ? { summary: null, reason: 'memory' } : { summary, reason: null };
}

type MergeKernel = (
  inputs: readonly { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }[],
) => { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };

interface MultiLayerMergeHostRefs {
  readonly workerHostRef: MutableRefObject<MultiLayerMergeWorkerHost | null>;
  readonly injectedWorkerHostRef: MutableRefObject<MultiLayerMergeWorkerHost | null | undefined>;
  readonly closedRef: MutableRefObject<boolean>;
  readonly mergeActiveRef: MutableRefObject<boolean>;
}

async function resolveMergeWorkerHost(
  refs: MultiLayerMergeHostRefs,
): Promise<MultiLayerMergeWorkerHost | null> {
  const injected = refs.injectedWorkerHostRef.current;
  if (injected !== undefined) {
    return injected;
  }
  if (refs.workerHostRef.current) {
    return refs.workerHostRef.current;
  }
  if (typeof Worker !== 'function') {
    return null;
  }
  const { createMultiLayerMergeWorkerHost } = await import('@/ui/canvas/pixelOps/multiLayerMergeWorkerHost');
  const created = await createMultiLayerMergeWorkerHost();
  if (!created) {
    return null;
  }
  if (refs.closedRef.current) {
    created.dispose();
    return null;
  }
  if (refs.workerHostRef.current) {
    created.dispose();
    return refs.workerHostRef.current;
  }
  refs.workerHostRef.current = created;
  return created;
}

async function loadMergeFallbackKernel(kind: MultiLayerMergeKind): Promise<MergeKernel> {
  return kind === 'exposure-fusion'
    ? (await import('@/lib/pixelOps/exposureFusion')).fuseExposures
    : (await import('@/lib/pixelOps/focusStack')).focusStack;
}

async function executeReviewedMerge(
  nativeOwner: ReviewedMergeOwner, reviewed: LayerPhotographicMergeRequest,
  summary: NonNullable<ReturnType<typeof multiLayerMergeSummary>>,
  ports: Pick<LayerMergeActionsPorts, 'compositorRef' | 'commitCompletedDocumentResourceCommand' | 'deferHeavyWork' | 'reviewedWorkIsAvailable'>,
  hostRefs: MultiLayerMergeHostRefs,
): Promise<LayerPhotographicMergeOutcome> {
  const { compositorRef, commitCompletedDocumentResourceCommand, deferHeavyWork, reviewedWorkIsAvailable } = ports;
  const owns = (phase: 'review' | 'execution' = 'review') => !hostRefs.closedRef.current
    && mergeOwnerCurrent(nativeOwner, useEditorStore.getState(), compositorRef.current)
    && nativeOwner.commit.deref() === commitCompletedDocumentResourceCommand && nativeOwner.defer.deref() === deferHeavyWork
    && reviewedWorkIsAvailable !== undefined && nativeOwner.work.deref() === reviewedWorkIsAvailable
    && reviewedWorkIsAvailable(phase) && reviewed.isCurrent();
  let workerHost = null as MultiLayerMergeWorkerHost | null;
  let merge = null as MergeKernel | null;
  try {
    if (!owns()) return { kind: 'retired' };
    workerHost = await resolveMergeWorkerHost(hostRefs);
    if (!workerHost) {
      if (!owns()) return { kind: 'retired' };
      merge = await loadMergeFallbackKernel(reviewed.kind);
    }
  } catch { return owns() ? { kind: 'refused', reason: 'load' } : { kind: 'retired' }; }
  if (!owns()) return { kind: 'retired' };
  let outcome: LayerPhotographicMergeOutcome = { kind: 'unconfirmed' };
  let started = false;
  let workPromise = null as Promise<void> | null;
  try {
    await deferHeavyWork(summary.busyLabel, () => {
      const run = (async () => {
        // A reviewed merge lands on its own schedule, so it waits for a stroke in progress; nothing below yields before the reads.
        await liveRasterGestureSettled();
        if (!owns('execution')) { outcome = { kind: 'retired' }; return; }
        const state = useEditorStore.getState();
        try { state.assertDocumentTransitionIdle(); state.assertDocumentMutationAuthority(); }
        catch { outcome = { kind: 'refused', reason: 'unavailable' }; return; }
        if (!owns('execution')) { outcome = { kind: 'retired' }; return; }
        const source = state.document!, compositor = compositorRef.current!;
        let resultId: string | null = null;
        let publicationAttempted = false;
        let unsubscribe: () => void = () => undefined;
        let unsubscribeWorkerWatch: () => void = () => undefined;
        let myGeneration = null as number | null;
        if (!reviewed.onExecuting() || !owns('execution')) { outcome = { kind: 'retired' }; return; }
        started = true;
        try {
          compositor.invalidate();
          const inputs = summary.layerIds.map((layerId, index) => {
            if (!owns('execution')) throw new Error('Retired photographic merge.');
            const layer = findLayerById(source.layers, layerId);
            if (!layer) throw new Error('Missing photographic merge input.');
            const isolated: EditorDocument = {
              // Compositor traverses roots before group children; an isolated input has no ancestor or clipping base.
              ...source, layers: [{ ...layer, parentId: null, clipToBelow: false }], activeLayerId: layer.id, selection: null,
              revision: source.revision + 1000003 + index,
            };
            const readback = readPixelOnlyDocumentOutput('flatten', isolated, (target) => compositor.readCompositePixelsSrgb(target));
            return { width: readback.width, height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length) };
          });
          if (!owns('execution')) throw new Error('Retired photographic merge.');
          let output: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };
          if (workerHost) {
            if (workerHost.busy || hostRefs.mergeActiveRef.current) {
              workerHost.cancel('A newer merge superseded the previous merge.');
            }
            const identity = workerHost.nextIdentity(source.id, source.revision);
            myGeneration = identity.generation;
            hostRefs.mergeActiveRef.current = true;
            unsubscribeWorkerWatch = useEditorStore.subscribe(() => {
              if (!owns('execution')) {
                workerHost.cancel('The document or review context changed before the merge finished.');
              }
            });
            const workerOutcome = await workerHost.run({
              identity,
              kind: reviewed.kind,
              width: source.width,
              height: source.height,
              inputs: inputs.map((input) => input.data),
            });
            unsubscribeWorkerWatch();
            unsubscribeWorkerWatch = () => undefined;
            if (
              workerOutcome.kind !== 'ok'
              || workerHost.generation !== identity.generation
              || workerOutcome.width !== source.width
              || workerOutcome.height !== source.height
              || workerOutcome.data.byteLength !== source.width * source.height * 4
            ) {
              throw new Error('Retired photographic merge.');
            }
            output = { width: workerOutcome.width, height: workerOutcome.height, data: workerOutcome.data };
          } else {
            output = merge!(inputs);
          }
          // Post-compute publication fence: zero awaits from here through commitCompletedDocumentResourceCommand.
          if (!owns('execution')) throw new Error('Retired photographic merge.');
          // No waiting inside the fence: a stroke begun while the worker ran is not in the inputs, so it is rolled back and the person told.
          rollBackLiveRasterGesture('arrival');
          const outputPixels = new Uint8Array(output.data.buffer, output.data.byteOffset, output.data.length);
          const mergedLayer = createRasterLayer({ name: summary.layerName, width: output.width, height: output.height, parentId: summary.parentId });
          const afterLayers = [...source.layers];
          afterLayers.splice(summary.insertIndex, 0, mergedLayer);
          const after = replaceLayers(source, afterLayers, mergedLayer.id);
          // Structural normalization must not silently change a source while publishing this result.
          if (after.layers.length !== source.layers.length + 1 || after.layers[summary.insertIndex] !== mergedLayer
            || !source.layers.every((layer, index) => after.layers[index < summary.insertIndex ? index : index + 1] === layer)
            || !owns('execution')) throw new Error('Photographic merge source changed.');
          resultId = mergedLayer.id;
          compositor.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels);
          if (!owns('execution')) throw new Error('Retired photographic merge.');
          const beforePublication = useEditorStore.getState();
          beforePublication.assertDocumentTransitionIdle(); beforePublication.assertDocumentMutationAuthority();
          if (!owns('execution')) throw new Error('Retired photographic merge.');
          const trace = { foreign: false, published: null as EditorDocument | null, history: null as HistoryState | null };
          const expectedLayerState = setDocumentForLayerMutation(after, beforePublication, [mergedLayer.id]);
          const successor = (next: MergeState) => mergeContext(nativeOwner, next)
            && compositorRef.current === compositor && !compositor.isContextLost()
            && mergeDocumentMatches(after, next.document) && next.activeLayerId === mergedLayer.id
            && next.activeEditTarget?.kind === expectedLayerState.activeEditTarget?.kind
            && next.activeEditTarget?.layerId === expectedLayerState.activeEditTarget?.layerId
            && next.selectedEffectId === null && next.selectedLayerIds.length === 1 && next.selectedLayerIds[0] === mergedLayer.id
            && next.history.undoStack.at(-1)?.label === summary.historyLabel && mergeHistoryMatches(state.history, next.history);
          unsubscribe = useEditorStore.subscribe((next, previous) => {
            const live = useEditorStore.getState();
            if (trace.foreign) return;
            if (trace.published || previous !== beforePublication || live !== next || !successor(next)) {
              trace.foreign = true; return;
            }
            trace.published = next.document; trace.history = next.history;
          });
          if (!reviewed.onPublishing()) throw new Error('Retired photographic merge.');
          // The native observer owns this publication; exact admission still fences synchronous reentry.
          if (!mergeOwnerCurrent(nativeOwner, useEditorStore.getState(), compositorRef.current)
            || !reviewedWorkIsAvailable?.('execution') || !reviewed.isCurrent()) throw new Error('Photographic merge source changed.');
          publicationAttempted = true;
          const witness = commitCompletedDocumentResourceCommand(summary.historyLabel, source, after,
            () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels),
            () => undoUploadedLayerResource(compositorRef.current, mergedLayer.id), undefined, outputPixels.byteLength,
            { selectedLayerIdsAfter: [mergedLayer.id] });
          const live = useEditorStore.getState(), command = commandPublishedForWitness(witness);
          const confirmed = reviewedWorkIsAvailable?.('execution') === true && reviewed.isCurrent() && !trace.foreign && trace.published === live.document && trace.history === live.history
            && successor(live) && command !== null && command === live.history.undoStack.at(-1)
            && commandPublishedForDocument(live.document) === command && witness !== null && witness.documentId === live.document?.id
            && witness.revision === live.document?.revision;
          outcome = confirmed && live.document && witness ? { kind: 'confirmed', resultId: mergedLayer.id, resultName: mergedLayer.name,
            inputCount: summary.layerIds.length, isCurrent: mergeSettlementCurrent(nativeOwner, live, witness, compositorRef) }
            : { kind: 'unconfirmed' };
        } catch {
          outcome = { kind: 'unconfirmed' };
          // Once publication is attempted, native History/resource ownership must settle without compensating Undo.
          if (resultId && !publicationAttempted && !useEditorStore.getState().document?.layers.some((layer) => layer.id === resultId)) {
            try { compositor.disposeLayerResource(resultId); } catch { /* Cleanup uncertainty remains unconfirmed. */ }
          }
        } finally {
          unsubscribeWorkerWatch();
          unsubscribe();
          if (workerHost && myGeneration !== null && workerHost.generation === myGeneration) {
            hostRefs.mergeActiveRef.current = false;
          }
        }
      })();
      workPromise = run;
      return run;
    });
    if (workPromise) {
      await workPromise;
    }
  } catch { if (!started) outcome = owns() ? { kind: 'refused', reason: 'unavailable' } : { kind: 'retired' }; }
  return outcome;
}

export function useLayerMergeActions(ports: LayerMergeActionsPorts): LayerMergeActions {
  const {
    commitCompletedDocumentResourceCommand,
    commitCropRef,
    compositorRef,
    deferHeavyWork,
    multiLayerMergeWorkerHost,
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
    commitWithPixels: (pixels: ReadbackPixels) => void,
  ) => {
    // The readback below would bake a stroke still in progress into the merged pixels.
    rollBackLiveRasterGesture();
    if (beforeDocument.width * beforeDocument.height <= ASYNC_LAYER_MERGE_MIN_PIXELS) {
      compositor.invalidate();
      const pixels = withExactMergeReadback(compositor, () =>
        readPixelOnlyDocumentOutput('flatten', readTarget, (target) => compositor.readCompositePixelsSrgb(target)),
      );
      commitWithPixels(pixels);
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
        unsubscribe();
        if (controller.signal.aborted || !isCurrent()) {
          return;
        }
        if (!pixels) {
          showToast(EDITOR_ERROR.merge, 'error');
          return;
        }
        if (hasLiveRasterGesture()) {
          // A stroke begun while the read was in flight may be in these pixels or not: the read samples
          // the layer after a yield. The merge the person asked for stands, so the stroke goes (they are
          // told) and the pixels are read again, at once, from layers History owns.
          rollBackLiveRasterGesture('arrival');
          compositor.invalidate();
          commitWithPixels(withExactMergeReadback(compositor, () =>
            readPixelOnlyDocumentOutput('flatten', readTarget, (target) => compositor.readCompositePixelsSrgb(target)),
          ));
          return;
        }
        commitWithPixels(pixels);
      } catch {
        if (!closedRef.current) {
          showToast(EDITOR_ERROR.merge, 'error');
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
      showToast('No active selection to crop.', 'error');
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
        });
        compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
        const after = replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id);

        const witness = commitCompletedDocumentResourceCommand(
          'Flatten image',
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
          () => undoUploadedLayerResource(compositorRef.current, layer.id),
          undefined,
          pixels.data.byteLength,
        );
        registerRetiredMergeSourceResources(
          witness,
          currentDocument.layers.filter((existing) => existing.id !== layer.id).map((existing) => existing.id),
          compositorRef,
        );
        showDocumentEditSuccess(showToast, 'Image flattened', witness);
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
      showToast('Show at least one layer before stamping visible.', 'error');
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
        });
        compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);

        const afterLayers = [...currentDocument.layers];
        afterLayers.splice(summary.insertIndex, 0, layer);
        const after = replaceLayers(currentDocument, afterLayers, layer.id);

        const witness = commitCompletedDocumentResourceCommand(
          'Stamp visible',
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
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
      showToast('Merge Down is available for raster or adjustment layers above a non-group layer.', 'error');
      return;
    }

    const lockReason = layerMergeDownLockReason(currentDocument, lower);

    if (lockReason) {
      showToast(lockReason + ' to merge down.', 'error');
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
    runLayerMergeReadback(
      'Merging layer down',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      previewDocument,
      (pixels) => {
        const mergedLayer = createRasterLayer({
          name: lower.name + ' merged',
          width: currentDocument.width,
          height: currentDocument.height,
          parentId: lower.parentId,
          clipToBelow: lower.clipToBelow,
          ...(inheritedLayer
            ? {
                blendMode: inheritedLayer.blendMode === 'pass-through' ? 'normal' : inheritedLayer.blendMode,
                opacity: inheritedLayer.opacity,
                blendIf: inheritedLayer.blendIf,
              }
            : {}),
        });
        compositor.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data);

        const afterLayers = currentDocument.layers.filter((_, index) => index !== lowerIndex && index !== activeIndex);
        afterLayers.splice(lowerIndex, 0, mergedLayer);
        const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);
        const liveSelected = useEditorStore.getState().selectedLayerIds;
        const selectedLayerIdsAfter = [
          ...liveSelected.filter((layerId) => layerId !== active.id && layerId !== lower.id),
          mergedLayer.id,
        ];

        const witness = commitCompletedDocumentResourceCommand(
          'Merge down',
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data),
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
        showDocumentEditSuccess(showToast, 'Merged layer down', witness);
      },
    );
  }, [commitCompletedDocumentResourceCommand, compositorRef, runLayerMergeReadback, showToast]);

  /** Merge Layers, Merge Group and Merge Visible: one layer in place of a set, in one History step. */
  const mergeLayers = useCallback((kind: LayerMergeSetKind) => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;
    if (!compositor || !currentDocument) return;

    const roots = normalizeLayerOperationIds(currentDocument, currentState.selectedLayerIds, 'structural');
    const { disabledReason, label, plan } = layerMergeSetMeta(currentDocument, kind, roots);
    if (!plan) {
      showToast((disabledReason ?? 'Select two or more layers first') + '.', 'error');
      return;
    }

    runLayerMergeReadback(
      kind === 'visible' ? 'Merging visible layers' : 'Merging layers',
      currentDocument,
      currentState.documentReplacementEpoch,
      compositor,
      plan.readTarget,
      (pixels) => {
        const layer = createRasterLayer({ ...plan.merged, width: currentDocument.width, height: currentDocument.height });
        compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
        const after = replaceLayers(currentDocument, layersAfterMergeSet(currentDocument, plan, layer), layer.id);
        const looksDifferent = plan.mayLookDifferent && compositesDiffer(compositor, currentDocument, after);
        const witness = commitCompletedDocumentResourceCommand(
          label,
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
          () => undoUploadedLayerResource(compositorRef.current, layer.id),
          undefined,
          pixels.data.byteLength,
          { selectedLayerIdsAfter: [layer.id] },
        );
        registerRetiredMergeSourceResources(witness, [...plan.removedIds], compositorRef);
        showDocumentEditSuccess(showToast, layerMergeSetDone(label, plan, looksDifferent), witness);
      },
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
          ?? 'Select 2 to 8 visible raster layers to merge.',
        'error',
      );
      return;
    }

    // Two fences, because the input count alone does not bound memory: every input is a
    // document-sized RGBA readback and they are all resident at once, on top of the float
    // pyramids. Refuse politely rather than letting the allocation take the tab down —
    // there is no mid-flight cancel to escape a merge that was started too big.
    const inputBytes = summary.layerIds.length * currentDocument.width * currentDocument.height * 4;
    const workingSetBytes = estimateMultiLayerMergeBytes(
      summary.layerIds.length,
      currentDocument.width,
      currentDocument.height,
    );

    if (inputBytes > MAX_RGBA8_BUFFER_BYTES || workingSetBytes > MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES) {
      showToast(
        'Merging ' + countNoun(summary.layerIds.length, 'layer') + ' at '
        + dimensionText(currentDocument.width, currentDocument.height)
        + ' needs about ' + byteSizeText(workingSetBytes)
        + ' of memory. Select fewer layers or scale the image down.',
        'error',
      );
      return;
    }

    let workerHost = null as MultiLayerMergeWorkerHost | null;
    let merge = null as MergeKernel | null;
    try {
      workerHost = await resolveMergeWorkerHost({
        workerHostRef,
        injectedWorkerHostRef,
        closedRef,
        mergeActiveRef,
      });
      if (!workerHost) {
        merge = await loadMergeFallbackKernel(kind);
      }
    } catch {
      if (!closedRef.current) {
        showToast(EDITOR_ERROR.merge, 'error');
      }
      return;
    }

    if (closedRef.current) {
      return;
    }

    let identity = null as ReturnType<MultiLayerMergeWorkerHost['nextIdentity']> | null;
    if (workerHost) {
      if (workerHost.busy || mergeActiveRef.current) {
        workerHost.cancel('A newer merge superseded the previous merge.');
      }
      identity = workerHost.nextIdentity(currentDocument.id, currentDocument.revision);
      mergeActiveRef.current = true;
    }

    const documentStillCurrent = (): boolean => {
      const liveDocument = useEditorStore.getState().document;
      return !closedRef.current
        && compositorRef.current === compositor
        && compositor.isContextLost?.() !== true
        && liveDocument === currentDocument
        && liveDocument.id === currentDocument.id
        && liveDocument.revision === currentDocument.revision;
    };

    let workPromise = null as Promise<void> | null;
    try {
      await deferHeavyWork(summary.busyLabel, () => {
        const run = (async () => {
          let unsubscribeWorkerWatch: () => void = () => undefined;
          try {
            if (workerHost && identity && workerHost.generation !== identity.generation) {
              return;
            }
            // The dynamic import above yielded to the event loop; anything could have
            // happened to the document while it resolved.
            if (!documentStillCurrent()) {
              if (!closedRef.current) {
                showToast('The document changed before the merge could start, so nothing was merged. Try again.', 'error');
              }
              return;
            }

            // The roll-back at the top ran before the awaits above; a stroke begun since would be read into the inputs.
            rollBackLiveRasterGesture('arrival');
            compositor.invalidate();

            const inputs = summary.layerIds.map((layerId, index) => {
              const layer = findLayerById(currentDocument.layers, layerId);

              if (!layer) {
                throw new Error('A selected merge input disappeared.');
              }

              const isolated: EditorDocument = {
                ...currentDocument,
                // Root the single input as in executeReviewedMerge; the selection must not crop its readback.
                layers: [{ ...layer, parentId: null, clipToBelow: false }],
                activeLayerId: layer.id,
                selection: null,
                // Distinct per input: the compositor caches by document id + revision.
                revision: currentDocument.revision + 1000003 + index,
              };
              const readback = readPixelOnlyDocumentOutput(
                'flatten',
                isolated,
                (target) => compositor.readCompositePixelsSrgb(target),
              );

              return {
                width: readback.width,
                height: readback.height,
                data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
              };
            });

            let output: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };
            if (workerHost && identity) {
              if (workerHost.generation !== identity.generation) {
                return;
              }
              let cancelledForDocumentChange = false;
              unsubscribeWorkerWatch = useEditorStore.subscribe(() => {
                if (!documentStillCurrent()) {
                  cancelledForDocumentChange = true;
                  workerHost.cancel('The document changed before the merge could finish, so nothing was merged. Try again.');
                }
              });
              const workerOutcome = await workerHost.run({
                identity,
                kind,
                width: currentDocument.width,
                height: currentDocument.height,
                inputs: inputs.map((input) => input.data),
              });
              unsubscribeWorkerWatch();
              unsubscribeWorkerWatch = () => undefined;

              if (workerOutcome.kind === 'cancelled') {
                if (cancelledForDocumentChange && !closedRef.current) {
                  showToast('The document changed before the merge could finish, so nothing was merged. Try again.', 'error');
                }
                return;
              }
              if (workerOutcome.kind !== 'ok') {
                if (!closedRef.current) {
                  showToast(EDITOR_ERROR.merge, 'error');
                }
                return;
              }
              if (
                workerOutcome.width !== currentDocument.width
                || workerOutcome.height !== currentDocument.height
                || workerOutcome.data.byteLength !== currentDocument.width * currentDocument.height * 4
              ) {
                if (!closedRef.current) {
                  showToast(EDITOR_ERROR.merge, 'error');
                }
                return;
              }
              output = { width: workerOutcome.width, height: workerOutcome.height, data: workerOutcome.data };
            } else {
              output = merge!(inputs);
            }

            // Post-compute publication fence: zero yields from here through History commit.
            if (workerHost && identity && workerHost.generation !== identity.generation) {
              return;
            }
            if (!documentStillCurrent()) {
              if (!closedRef.current) {
                showToast('The document changed before the merge could finish, so nothing was merged. Try again.', 'error');
              }
              return;
            }

            // A stroke begun while the worker ran is not in the inputs; History must not publish around it.
            rollBackLiveRasterGesture('arrival');
            const outputPixels = new Uint8Array(output.data.buffer, output.data.byteOffset, output.data.length);
            const mergedLayer = createRasterLayer({
              name: summary.layerName,
              width: output.width,
              height: output.height,
              parentId: summary.parentId,
            });
            compositor.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels);

            const afterLayers = [...currentDocument.layers];
            afterLayers.splice(summary.insertIndex, 0, mergedLayer);
            const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);

            const witness = commitCompletedDocumentResourceCommand(
              summary.historyLabel,
              currentDocument,
              after,
              () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels),
              () => undoUploadedLayerResource(compositorRef.current, mergedLayer.id),
              undefined,
              outputPixels.byteLength,
              { selectedLayerIdsAfter: [mergedLayer.id] },
            );
            showDocumentEditSuccess(
              showToast,
              summary.historyLabel + ' of ' + countNoun(summary.layerIds.length, 'layer'),
              witness,
            );
          } catch {
            if (!closedRef.current) {
              showToast(EDITOR_ERROR.merge, 'error');
            }
          } finally {
            unsubscribeWorkerWatch();
            if (workerHost && identity && workerHost.generation === identity.generation) {
              mergeActiveRef.current = false;
            }
          }
        })();
        workPromise = run;
        return run;
      });
      if (workPromise) {
        await workPromise;
      }
    } catch {
      if (!closedRef.current) {
        showToast(EDITOR_ERROR.merge, 'error');
      }
    } finally {
      if (workerHost && identity && workerHost.generation === identity.generation) {
        mergeActiveRef.current = false;
      }
    }
  }, [commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, showToast]);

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
      return executeReviewedMerge(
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
