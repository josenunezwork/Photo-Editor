import { EDITOR_ACTION_ERROR_COPY as EDITOR_ERROR } from '@/ui/canvas/editorActionErrorCopy';
import { type MutableRefObject } from 'react';
import type { LayerPhotographicMergeOutcome, LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { planPushCommand, type HistoryState } from '@/state/history';
import { setDocumentForLayerMutation } from '@/state/layerStateHelpers';
import type { Compositor } from '@/engine/Compositor';
import { multiLayerMergeSummary, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { countNoun } from '@/lib/shell/copyFormat';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, liveRasterGestureSettled, rollBackLiveRasterGesture, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { MultiLayerMergeWorkerHost } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';
import {
  COMPOSITOR_MERGE_METHODS, mergeContext, mergeOwnerCurrent, type LayerMergeActionsPorts, type MergeState,
  type MultiLayerMergeHostRefs, type ReviewedMergeOwner, undoUploadedLayerResource,
} from './useLayerMergeActions';

// The merge itself, loaded when a merge starts. `useLayerMergeActions.ts` keeps the refusals and the review binding,
// which must answer before anything loads. The two methods are stored after the install, so a first merge can be offline.

const MERGE_LOAD_FAILED = 'The merge could not load. Your photo is unchanged. Check your connection and try again.';

const mergedAiMade = (document: EditorDocument, layerIds: readonly string[]) =>
  aiMadeIn({ ...document, layers: document.layers.filter((layer) => layerIds.includes(layer.id)) });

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

type MergeKernelResult = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly notice?: string;
  readonly keptCount?: number;
};

type MergeKernel = (
  inputs: readonly { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }[],
  opts?: { readonly strength?: number; readonly layerNames?: readonly string[] },
) => MergeKernelResult;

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
  const { runPhotographicMerge } = await import('@/lib/pixelOps/multiShotStacks');
  return (inputs, opts) => {
    const merged = runPhotographicMerge(kind, inputs, {
      align: true,
      ...(opts?.strength !== undefined ? { strength: opts.strength } : {}),
      ...(opts?.layerNames?.length ? { layerNames: opts.layerNames } : {}),
    });
    return {
      ...merged.image,
      ...(merged.notice ? { notice: merged.notice } : {}),
      ...(merged.keptCount !== undefined ? { keptCount: merged.keptCount } : {}),
    };
  };
}

export async function executeReviewedMerge(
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
        let userCancelled = false;
        const readController = new AbortController();
        const cancelActiveMerge = () => {
          userCancelled = true;
          readController.abort();
          workerHost?.cancel('The merge was canceled.');
        };
        try {
          reviewed.onCancelReady?.(cancelActiveMerge);
          unsubscribeWorkerWatch = useEditorStore.subscribe(() => {
            if (!owns('execution')) {
              readController.abort();
              workerHost?.cancel('The document or review context changed before the merge finished.');
            }
          });
          compositor.invalidate();
          const largePhoto = source.width * source.height >= 4_000_000;
          const inputs: { width: number; height: number; data: Uint8ClampedArray }[] = [];
          const inputNames: string[] = [];
          for (let index = 0; index < summary.layerIds.length; index += 1) {
            if (userCancelled || !owns('execution')) throw new Error('Retired photographic merge.');
            if (largePhoto) {
              reviewed.onProgress?.(
                Math.max(0.01, (index / summary.layerIds.length) * 0.14),
                `Reading photo ${index + 1} of ${summary.layerIds.length}…`,
              );
              await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
              if (userCancelled || !owns('execution')) throw new Error('Retired photographic merge.');
              rollBackLiveRasterGesture('arrival');
            }
            const layerId = summary.layerIds[index]!;
            const layer = findLayerById(source.layers, layerId);
            if (!layer) throw new Error('Missing photographic merge input.');
            inputNames.push(layer.name);
            const isolated: EditorDocument = {
              // Compositor traverses roots before group children; an isolated input has no ancestor or clipping base.
              ...source, layers: [{ ...layer, parentId: null, clipToBelow: false }], activeLayerId: layer.id, selection: null,
              revision: source.revision + 1000003 + index,
            };
            const readback = largePhoto && typeof compositor.readCompositePixelsSrgbAsync === 'function'
              ? await readPixelOnlyDocumentOutput(
                'flatten',
                isolated,
                (target) => compositor.readCompositePixelsSrgbAsync(target, readController.signal),
              )
              : readPixelOnlyDocumentOutput('flatten', isolated, (target) => compositor.readCompositePixelsSrgb(target));
            if (!readback || userCancelled || !owns('execution')) throw new Error('Retired photographic merge.');
            inputs.push({
              width: readback.width, height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
            });
          }
          if (userCancelled || !owns('execution')) throw new Error('Retired photographic merge.');
          let output: MergeKernelResult;
          if (workerHost) {
            if (workerHost.busy || hostRefs.mergeActiveRef.current) {
              workerHost.cancel('A newer merge superseded the previous merge.');
            }
            const identity = workerHost.nextIdentity(source.id, source.revision);
            myGeneration = identity.generation;
            hostRefs.mergeActiveRef.current = true;
            const progressBase = largePhoto ? 0.15 : 0;
            const progressSpan = 1 - progressBase;
            reviewed.onProgress?.(Math.max(0.05, progressBase), 'Finding shared points…');
            const inputViews = inputs.map((input) => input.data);
            inputs.length = 0;
            const workerOutcome = await workerHost.run({
              identity,
              kind: reviewed.kind,
              width: source.width,
              height: source.height,
              align: true,
              ...(reviewed.strength !== undefined ? { strength: reviewed.strength } : {}),
              layerNames: inputNames,
              onProgress: reviewed.onProgress
                ? (fraction, step) => reviewed.onProgress?.(progressBase + fraction * progressSpan, step)
                : undefined,
              inputs: inputViews,
            });
            reviewed.onCancelReady?.(null);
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
            output = {
              width: workerOutcome.width,
              height: workerOutcome.height,
              data: workerOutcome.data,
              ...(workerOutcome.notice ? { notice: workerOutcome.notice } : {}),
              ...(workerOutcome.keptCount !== undefined ? { keptCount: workerOutcome.keptCount } : {}),
            };
          } else {
            reviewed.onCancelReady?.(null);
            unsubscribeWorkerWatch();
            unsubscribeWorkerWatch = () => undefined;
            output = merge!(inputs, {
              ...(reviewed.strength !== undefined ? { strength: reviewed.strength } : {}),
              layerNames: inputNames,
            });
          }
          // Post-compute publication fence: zero awaits from here through commitCompletedDocumentResourceCommand.
          if (!owns('execution')) throw new Error('Retired photographic merge.');
          if (output.keptCount !== undefined && output.keptCount < 2) {
            outcome = { kind: 'refused', reason: 'no-match', ...(output.notice ? { notice: output.notice } : {}) };
            return;
          }
          // No waiting inside the fence: a stroke begun while the worker ran is not in the inputs, so it is rolled back and the person told.
          rollBackLiveRasterGesture('arrival');
          const outputPixels = new Uint8Array(output.data.buffer, output.data.byteOffset, output.data.length);
          const mergedLayer = createRasterLayer({ name: summary.layerName, width: output.width, height: output.height, parentId: summary.parentId,
            aiMade: mergedAiMade(source, summary.layerIds) });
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
            inputCount: output.keptCount ?? summary.layerIds.length, ...(output.notice ? { notice: output.notice } : {}),
            isCurrent: mergeSettlementCurrent(nativeOwner, live, witness, compositorRef) }
            : { kind: 'unconfirmed' };
        } catch {
          outcome = { kind: 'unconfirmed' };
          // Once publication is attempted, native History/resource ownership must settle without compensating Undo.
          if (resultId && !publicationAttempted && !useEditorStore.getState().document?.layers.some((layer) => layer.id === resultId)) {
            try { compositor.disposeLayerResource(resultId); } catch { /* Cleanup uncertainty remains unconfirmed. */ }
          }
        } finally {
          reviewed.onCancelReady?.(null);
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

/** Runs an admitted multi-layer merge; the document must still be `currentDocument` when it starts and when it lands. */
export async function executeMultiLayerMerge(
  { compositor, currentDocument, kind, summary }: {
    readonly compositor: Compositor;
    readonly currentDocument: EditorDocument;
    readonly kind: MultiLayerMergeKind;
    readonly summary: NonNullable<ReturnType<typeof multiLayerMergeSummary>>;
  },
  { commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, setBusyLabel, setCancellableBusyWork, showToast }:
    Pick<LayerMergeActionsPorts, 'commitCompletedDocumentResourceCommand' | 'compositorRef' | 'deferHeavyWork' | 'setBusyLabel' | 'setCancellableBusyWork' | 'showToast'>,
  hostRefs: MultiLayerMergeHostRefs,
): Promise<void> {
  const { closedRef, mergeActiveRef } = hostRefs;
  let workerHost = null as MultiLayerMergeWorkerHost | null;
  let merge = null as MergeKernel | null;
  try {
    workerHost = await resolveMergeWorkerHost(hostRefs);
    if (!workerHost) {
      merge = await loadMergeFallbackKernel(kind);
    }
  } catch {
    if (!closedRef.current) {
      showToast(MERGE_LOAD_FAILED, 'error');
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
  let userCancelled = false;
  const readController = new AbortController();
  const busyOwner = {};
  const cancelActiveMerge = () => {
    userCancelled = true;
    readController.abort();
    workerHost?.cancel('The merge was canceled.');
  };
  const updateBusyProgress = (label: string) => {
    if (closedRef.current || userCancelled) return;
    setBusyLabel?.(label);
    if (workerHost) {
      setCancellableBusyWork?.({ cancel: cancelActiveMerge, label, owner: busyOwner });
    }
  };
  try {
    if (workerHost) {
      setCancellableBusyWork?.({ cancel: cancelActiveMerge, label: summary.busyLabel, owner: busyOwner });
    }
    await deferHeavyWork(summary.busyLabel, () => {
      const run = (async () => {
        let unsubscribeWorkerWatch: () => void = () => undefined;
        try {
          if (userCancelled || (workerHost && identity && workerHost.generation !== identity.generation)) {
            return;
          }
          // The dynamic import above yielded to the event loop; anything could have
          // happened to the document while it resolved.
          if (!documentStillCurrent()) {
            if (!closedRef.current) {
              showToast('The photo changed before the merge could start, so nothing was merged. Try again.', 'refused');
            }
            return;
          }

          // The roll-back at the top ran before the awaits above; a stroke begun since would be read into the inputs.
          rollBackLiveRasterGesture('arrival');
          compositor.invalidate();

          const largePhoto = currentDocument.width * currentDocument.height >= 4_000_000;
          const inputs: { width: number; height: number; data: Uint8ClampedArray }[] = [];
          const inputNames: string[] = [];
          for (let index = 0; index < summary.layerIds.length; index += 1) {
            if (userCancelled || (workerHost && identity && workerHost.generation !== identity.generation)) {
              return;
            }
            if (largePhoto) {
              updateBusyProgress(`Reading photo ${index + 1} of ${summary.layerIds.length}…`);
              await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
              if (userCancelled || (workerHost && identity && workerHost.generation !== identity.generation)) {
                return;
              }
              if (!documentStillCurrent()) {
                if (!closedRef.current) {
                  showToast('The photo changed before the merge could start, so nothing was merged. Try again.', 'refused');
                }
                return;
              }
            }
            const layerId = summary.layerIds[index]!;
            const layer = findLayerById(currentDocument.layers, layerId);

            if (!layer) {
              throw new Error('A selected merge input disappeared.');
            }
            inputNames.push(layer.name);

            const isolated: EditorDocument = {
              ...currentDocument,
              // Root the single input as in executeReviewedMerge; the selection must not crop its readback.
              layers: [{ ...layer, parentId: null, clipToBelow: false }],
              activeLayerId: layer.id,
              selection: null,
              // Distinct per input: the compositor caches by document id + revision.
              revision: currentDocument.revision + 1000003 + index,
            };
            const readback = largePhoto && typeof compositor.readCompositePixelsSrgbAsync === 'function'
              ? await readPixelOnlyDocumentOutput(
                'flatten',
                isolated,
                (target) => compositor.readCompositePixelsSrgbAsync(target, readController.signal),
              )
              : readPixelOnlyDocumentOutput(
                'flatten',
                isolated,
                (target) => compositor.readCompositePixelsSrgb(target),
              );
            if (!readback || userCancelled || (workerHost && identity && workerHost.generation !== identity.generation)) {
              return;
            }
            if (!documentStillCurrent()) {
              if (!closedRef.current) {
                showToast('The photo changed before the merge could start, so nothing was merged. Try again.', 'refused');
              }
              return;
            }

            inputs.push({
              width: readback.width,
              height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
            });
          }

          let output: MergeKernelResult;
          if (workerHost && identity) {
            if (userCancelled || workerHost.generation !== identity.generation) {
              return;
            }
            let cancelledForDocumentChange = false;
            unsubscribeWorkerWatch = useEditorStore.subscribe(() => {
              if (!documentStillCurrent()) {
                cancelledForDocumentChange = true;
                workerHost.cancel('The photo changed before the merge could finish, so nothing was merged. Try again.');
              }
            });
            const inputViews = inputs.map((input) => input.data);
            inputs.length = 0;
            const workerOutcome = await workerHost.run({
              identity,
              kind,
              width: currentDocument.width,
              height: currentDocument.height,
              align: true,
              layerNames: inputNames,
              onProgress: (fraction, step) => {
                const pct = Math.max(1, Math.min(99, Math.round(fraction * 100)));
                updateBusyProgress(`${step} (${pct}%)`);
              },
              inputs: inputViews,
            });
            unsubscribeWorkerWatch();
            unsubscribeWorkerWatch = () => undefined;

            if (workerOutcome.kind === 'cancelled') {
              if (!userCancelled && cancelledForDocumentChange && !closedRef.current) {
                showToast('The photo changed before the merge could finish, so nothing was merged. Try again.', 'refused');
              }
              return;
            }
            if (workerOutcome.kind !== 'ok') {
              if (!closedRef.current) {
                showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
              }
              return;
            }
            if (
              workerOutcome.width !== currentDocument.width
              || workerOutcome.height !== currentDocument.height
              || workerOutcome.data.byteLength !== currentDocument.width * currentDocument.height * 4
            ) {
              if (!closedRef.current) {
                showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
              }
              return;
            }
            output = {
              width: workerOutcome.width,
              height: workerOutcome.height,
              data: workerOutcome.data,
              ...(workerOutcome.notice ? { notice: workerOutcome.notice } : {}),
              ...(workerOutcome.keptCount !== undefined ? { keptCount: workerOutcome.keptCount } : {}),
            };
          } else {
            output = merge!(inputs, { layerNames: inputNames });
          }

          // Post-compute publication fence: zero yields from here through History commit.
          if (workerHost && identity && workerHost.generation !== identity.generation) {
            return;
          }
          if (!documentStillCurrent()) {
            if (!closedRef.current) {
              showToast('The photo changed before the merge could finish, so nothing was merged. Try again.', 'refused');
            }
            return;
          }
          if (output.keptCount !== undefined && output.keptCount < 2) {
            if (!closedRef.current) {
              showToast(output.notice ?? 'These photos do not show the same scene, so nothing was merged.', 'refused');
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
            aiMade: mergedAiMade(currentDocument, summary.layerIds),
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
          const usedCount = output.keptCount ?? summary.layerIds.length;
          const baseDone = summary.historyLabel + ' of ' + countNoun(usedCount, 'layer');
          showDocumentEditSuccess(
            showToast,
            output.notice ? baseDone + '. ' + output.notice : baseDone,
            witness,
          );
        } catch {
          if (!closedRef.current) {
            showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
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
      showToast(pixelFailureReason(EDITOR_ERROR.merge), 'error');
    }
  } finally {
    setCancellableBusyWork?.((current) => (current?.owner === busyOwner ? null : current));
    if (workerHost && identity && workerHost.generation === identity.generation) {
      mergeActiveRef.current = false;
    }
  }
}
