import { Compositor } from '@/engine/Compositor';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImagePublication } from '@/lib/automation/generalImage/types';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImageOverlayPixelsAreSparse, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

export interface GeneralImageCanvasEnvironment {
  readonly compositor: () => Compositor | null;
  readonly generation: () => number;
}

/** A lazy canvas host that retains native resource and history authority. */
export function createGeneralImageCanvasPort(environment: GeneralImageCanvasEnvironment): GeneralImageCanvasPort {
  let nextSourceKey = 1;
  const captures = new WeakMap<object, Readonly<{
    document: object;
    replacementEpoch: number;
    history: object;
    bridge: LayerResourceBridge;
    compositor: Compositor;
    generation: number;
    resources: NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>;
    sourceKey: string;
  }>>();
  let currentSource: Readonly<{
    document: object;
    replacementEpoch: number;
    history: object;
    bridge: LayerResourceBridge;
    compositor: Compositor;
    generation: number;
    resources: NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>;
    sourceKey: string;
  }> | null = null;
  const sourceKeyFor = (state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): string | null => {
    const document = state.document;
    const resources = document ? compositor.captureDocumentResourceWitness(document) : null;
    if (!document || !state.resourceBridge || !resources) return null;
    if (currentSource && currentSource.document === document && currentSource.replacementEpoch === state.documentReplacementEpoch
      && currentSource.history === state.history && currentSource.bridge === state.resourceBridge
      && currentSource.compositor === compositor && currentSource.generation === generation
      && compositor.documentResourceWitnessMatches(currentSource.resources!)) return currentSource.sourceKey;
    const issued = Object.freeze({
      document,
      replacementEpoch: state.documentReplacementEpoch,
      history: state.history,
      bridge: state.resourceBridge,
      compositor,
      generation,
      resources,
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
        || !capture || capture.document !== source || capture.replacementEpoch !== before.documentReplacementEpoch
        || capture.history !== before.history || capture.bridge !== before.resourceBridge || capture.compositor !== compositor
        || !compositor.documentResourceWitnessMatches(capture.resources)
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
      const pixels = encodeGeneralImagePixels(raw.width, raw.height, raw.data);
      if (!pixels || !generalImageSignalIsLive(signal) || !compositor.documentResourceWitnessMatches(capture.resources)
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
        if (!target || !initialBridge || !capture || !compositor || capture.document !== target
          || capture.replacementEpoch !== initial.documentReplacementEpoch || capture.history !== historyBefore
          || capture.bridge !== initialBridge || capture.compositor !== compositor || capture.generation !== environment.generation()
          || !compositor.documentResourceWitnessMatches(capture.resources)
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
            || capture.document !== target || capture.replacementEpoch !== initial.documentReplacementEpoch
            || capture.history !== historyBefore || capture.bridge !== initialBridge || capture.compositor !== compositor
            || !compositor.documentResourceWitnessMatches(capture.resources)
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
        const beforeCommit = useEditorStore.getState();
        if (!generalImageSignalIsLive(signal)) { dispose(); return Object.freeze({ status: 'cancelled' as const }); }
        if (beforeCommit.document !== target || beforeCommit.resourceBridge !== initialBridge
          || beforeCommit.documentReplacementEpoch !== initial.documentReplacementEpoch || beforeCommit.history !== historyBefore
          || environment.compositor() !== compositor || environment.generation() !== capture.generation
          || !compositor.documentResourceWitnessMatches(capture.resources)
          || !generalImageBindingMatches(binding, beforeCommit.document, environment.generation())) { dispose(); return Object.freeze({ status: 'stale' as const }); }
        const label = 'Keep general image candidate';
        try {
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            label, target, draft, redo, () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id), undefined, candidate.byteLength,
          );
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && published.document.layers.some(publishedLayer => publishedLayer.id === layer.id)) {
            const sourceKey = sourceKeyFor(published, compositor, environment.generation());
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            return Object.freeze({ status: 'published' as const, historyEntryId: `general-image-${layer.id}`, layerId: layer.id, form, binding, sourceKey });
          }
          if (published.document?.id === target.id && published.document.revision === target.revision + 1
            && published.document.layers.some((candidateLayer) => candidateLayer.id === layer.id)) return Object.freeze({ status: 'uncertain' as const });
        } catch {
          const live = useEditorStore.getState();
          if (live.document?.id === target.id && live.document.revision === target.revision + 1
            && live.document.layers.some((candidateLayer) => candidateLayer.id === layer.id)) return Object.freeze({ status: 'uncertain' as const });
        }
        dispose();
        return Object.freeze({ status: 'failed' as const });
      }).catch(() => Object.freeze({ status: 'unavailable' as const }));
    },
  });
}
