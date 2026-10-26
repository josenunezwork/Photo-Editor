import { Compositor } from '@/engine/Compositor';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImagePublication } from '@/lib/automation/generalImage/types';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImageOverlayPixelsAreSparse, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

export interface GeneralImageCanvasEnvironment {
  readonly compositor: () => Compositor | null;
  readonly generation: () => number;
}

type SourceRecord = Readonly<{
  document: WeakRef<object>;
  replacementEpoch: number;
  history: WeakRef<object>;
  bridge: LayerResourceBridge;
  compositor: Compositor;
  generation: number;
  resources: WeakRef<NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>>;
  sourceKey: string;
}>;

/** A lazy canvas host that retains native resource and history authority. */
export function createGeneralImageCanvasPort(environment: GeneralImageCanvasEnvironment): GeneralImageCanvasPort {
  let nextSourceKey = 1;
  const captures = new WeakMap<object, SourceRecord>();
  const resourceWitnesses = new WeakMap<object, Readonly<{
    compositor: Compositor;
    witness: NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>;
  }>>();
  let currentSource: SourceRecord | null = null;
  const resourceWitnessFor = (document: Document, compositor: Compositor): NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>> | null => {
    const retained = resourceWitnesses.get(document);
    if (retained?.compositor === compositor && compositor.documentResourceWitnessMatches(retained.witness)) return retained.witness;
    const witness = compositor.captureDocumentResourceWitness(document);
    if (!witness) return null;
    resourceWitnesses.set(document, Object.freeze({ compositor, witness }));
    return witness;
  };
  const sourceResourcesMatch = (record: SourceRecord, document: object): boolean => {
    const resources = record.resources.deref();
    return record.document.deref() === document && resources !== undefined && record.compositor.documentResourceWitnessMatches(resources);
  };
  const sourceIsCurrent = (record: SourceRecord, state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): boolean => {
    const document = state.document;
    const history = record.history.deref();
    return document !== null && history !== undefined && state.history === history
      && state.documentReplacementEpoch === record.replacementEpoch && state.resourceBridge === record.bridge
      && compositor === record.compositor && generation === record.generation && sourceResourcesMatch(record, document);
  };
  const sourceKeyFor = (state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): string | null => {
    const document = state.document;
    if (!document || !state.resourceBridge) return null;
    if (currentSource && sourceIsCurrent(currentSource, state, compositor, generation)) return currentSource.sourceKey;
    const resources = resourceWitnessFor(document, compositor);
    if (!resources) return null;
    const issued = Object.freeze({
      document: new WeakRef(document),
      replacementEpoch: state.documentReplacementEpoch,
      history: new WeakRef(state.history),
      bridge: state.resourceBridge,
      compositor,
      generation,
      resources: new WeakRef(resources),
      sourceKey: `general-image-source-${nextSourceKey++}`,
    });
    currentSource = issued;
    return issued.sourceKey;
  };
  return Object.freeze({
    capture: async (signal: AbortSignal) => {
      if (!generalImageSignalIsLive(signal)) return null;
      const before = useEditorStore.getState();
      const source = before.document;
      const compositor = environment.compositor();
      const generation = environment.generation();
      if (!source || !compositor || !before.resourceBridge || !generalImageDimensionsAreAdmissible(source.width, source.height)) return null;
      const sourceKey = sourceKeyFor(before, compositor, generation);
      if (!sourceKey) return null;
      let raw;
      try {
        raw = readPixelOnlyDocumentOutput('general-image-capture', source, (target) => compositor.readCompositePixelsSrgb(target));
        checkedRgba8BufferByteLength(raw.width, raw.height, 'General image source');
      } catch { return null; }
      const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
      if (currentSource === null) return null;
      captures.set(binding, currentSource);
      const capture = currentSource;
      if (raw.width !== source.width || raw.height !== source.height || !generalImageSignalIsLive(signal)
        || environment.compositor() !== compositor
        || !capture || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
      const pixels = encodeGeneralImagePixels(raw.width, raw.height, raw.data);
      if (!pixels || !generalImageSignalIsLive(signal) || environment.compositor() !== compositor
        || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
      return Object.freeze({
        binding,
        sourceKey,
        asset: Object.freeze({ id: 'source', name: source.name || 'Current photo', role: 'source' as const, ...pixels }),
      });
    },
    publish: async ({ binding, pixels, name, form, signal }: Parameters<GeneralImageCanvasPort['publish']>[0]): Promise<GeneralImagePublication> => {
      if (!generalImageSignalIsLive(signal) || !generalImagePixelsAreAdmissible(pixels)) {
        return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'invalid' as const });
      }
      return automationExecutionGate.runExclusive(async () => {
        const initial = useEditorStore.getState();
        const target = initial.document;
        const initialBridge = initial.resourceBridge;
        const historyBefore = initial.history;
        const capture = captures.get(binding);
        const compositor = environment.compositor();
        if (!target || !initialBridge || !capture || !compositor || !sourceIsCurrent(capture, initial, compositor, environment.generation())
          || !generalImageBindingMatches(binding, target, environment.generation())) return Object.freeze({ status: 'stale' as const });
        if (pixels.width !== target.width || pixels.height !== target.height) return Object.freeze({ status: 'invalid' as const });
        const decoded = decodeGeneralImagePixels(pixels);
        if (!decoded) return Object.freeze({ status: 'invalid' as const });
        if (form === 'overlay' && !generalImageOverlayPixelsAreSparse(decoded)) return Object.freeze({ status: 'invalid' as const });
        const candidate = decoded.slice();
        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        if (!generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return Object.freeze({ status: 'stale' as const });
        const layer = createRasterLayer({ name: sanitizeFileName(name.trim() || 'General image candidate'), width: pixels.width, height: pixels.height });
        // A candidate is a complete composite; visible source roots would refill
        // transparent output pixels. History retains their original visibility.
        const hiddenSource = form === 'replacement' ? { ...target, layers: target.layers.map(sourceLayer => sourceLayer.parentId === null ? { ...sourceLayer, visible: false } : sourceLayer) } : target;
        const draft = { ...addLayer(hiddenSource, layer), revision: target.revision };
        const admission = admitPredictedDocumentByteGrowth({
          beforeDocument: target,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
          historyBytes: historyBefore.estimatedMemoryBytes,
          additionalCommandHistoryBytes: candidate.byteLength,
        });
        if (!admission.admitted) return Object.freeze({ status: 'failed' as const });
        const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
        const dispose = () => {
          try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* A refused provisional resource must not publish. */ }
        };
        const installInitial = () => {
          const live = useEditorStore.getState();
          const bridge = live.resourceBridge;
          const installPixels = bridge?.installLayerPixelsChecked;
          if (!generalImageSignalIsLive(signal) || bridge !== initialBridge || !installPixels
            || !sourceIsCurrent(capture, live, compositor, environment.generation())
            || !generalImageBindingMatches(binding, live.document, environment.generation())
            || installPixels.call(bridge, layer, pixels.width, pixels.height, candidate) !== true) {
            throw new Error('General image candidate lost its checked publication boundary.');
          }
          installedBridgeRef.current = bridge;
        };
        const redo = () => {
          const bridge = useEditorStore.getState().resourceBridge;
          const installPixels = bridge?.installLayerPixelsChecked;
          if (!installPixels || installPixels.call(bridge, layer, pixels.width, pixels.height, candidate) !== true) {
            throw new Error('General image candidate could not restore its checked resource.');
          }
          installedBridgeRef.current = bridge;
        };
        installedBridgeRef.current = initialBridge;
        try { installInitial(); } catch {
          dispose();
          return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
        }
        const installedResources = compositor.captureLayerResourceWitness(layer.id, pixels.width, pixels.height);
        if (!installedResources) { dispose(); return Object.freeze({ status: 'failed' as const }); }
        const beforeCommit = useEditorStore.getState();
        if (!generalImageSignalIsLive(signal)) { dispose(); return Object.freeze({ status: 'cancelled' as const }); }
        if (beforeCommit.document !== target || beforeCommit.resourceBridge !== initialBridge
          || !sourceIsCurrent(capture, beforeCommit, compositor, environment.generation())
          || environment.compositor() !== compositor || environment.generation() !== capture.generation
          || !compositor.layerResourceWitnessMatches(installedResources)
          || !generalImageBindingMatches(binding, beforeCommit.document, environment.generation())) { dispose(); return Object.freeze({ status: 'stale' as const }); }
        const label = 'Keep general image candidate';
        let commitAttempted = false;
        try {
          commitAttempted = true;
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            label, target, draft, redo, () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id), undefined, candidate.byteLength,
          );
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && published.document.layers.some(publishedLayer => publishedLayer.id === layer.id)
            && published.resourceBridge === initialBridge && published.documentReplacementEpoch === initial.documentReplacementEpoch
            && environment.compositor() === compositor && environment.generation() === capture.generation
            && sourceResourcesMatch(capture, target) && compositor.layerResourceWitnessMatches(installedResources)) {
            const sourceKey = sourceKeyFor(published, compositor, environment.generation());
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            return Object.freeze({ status: 'published' as const, historyEntryId: `general-image-${layer.id}`, layerId: layer.id, form, binding, sourceKey });
          }
          if (published.document?.layers.some((candidateLayer) => candidateLayer.id === layer.id)
            || (command !== null && published.history.undoStack.includes(command))) return Object.freeze({ status: 'uncertain' as const });
        } catch {
          const live = useEditorStore.getState();
          if (commitAttempted || live.document?.layers.some((candidateLayer) => candidateLayer.id === layer.id)) return Object.freeze({ status: 'uncertain' as const });
        }
        dispose();
        return Object.freeze({ status: 'failed' as const });
      }).catch(() => Object.freeze({ status: 'unavailable' as const }));
    },
  });
}
