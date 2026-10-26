import { Compositor } from '@/engine/Compositor';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImagePublication } from '@/lib/automation/generalImage/types';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

export interface GeneralImageCanvasEnvironment {
  readonly compositor: () => Compositor | null;
  readonly generation: () => number;
}

/** A lazy canvas host that retains native resource and history authority. */
export function createGeneralImageCanvasPort(environment: GeneralImageCanvasEnvironment): GeneralImageCanvasPort {
  const capturedDocuments = new WeakMap<object, object>();
  return Object.freeze({
    capture: async (signal: AbortSignal) => {
      if (!generalImageSignalIsLive(signal)) return null;
      const before = useEditorStore.getState();
      const source = before.document;
      const compositor = environment.compositor();
      const generation = environment.generation();
      if (!source || !compositor || !generalImageDimensionsAreAdmissible(source.width, source.height)) return null;
      let raw;
      try {
        raw = readPixelOnlyDocumentOutput('general-image-capture', source, (target) => compositor.readCompositePixelsSrgb(target));
        checkedRgba8BufferByteLength(raw.width, raw.height, 'General image source');
      } catch { return null; }
      const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
      if (raw.width !== source.width || raw.height !== source.height || !generalImageSignalIsLive(signal)
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
      const pixels = encodeGeneralImagePixels(raw.width, raw.height, raw.data);
      if (!pixels || !generalImageSignalIsLive(signal)
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
      capturedDocuments.set(binding, source);
      return Object.freeze({
        binding,
        sourceKey: null,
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
        if (!target || !initialBridge || capturedDocuments.get(binding) !== target
          || !generalImageBindingMatches(binding, target, environment.generation())) return Object.freeze({ status: 'stale' as const });
        if (pixels.width !== target.width || pixels.height !== target.height) return Object.freeze({ status: 'invalid' as const });
        const decoded = decodeGeneralImagePixels(pixels);
        if (!decoded) return Object.freeze({ status: 'invalid' as const });
        const candidate = decoded.slice();
        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        if (!generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return Object.freeze({ status: 'stale' as const });
        const layer = createRasterLayer({ name: sanitizeFileName(name.trim() || 'General image candidate'), width: pixels.width, height: pixels.height });
        // A candidate is a complete composite; visible source roots would refill
        // transparent output pixels. History retains their original visibility.
        const hiddenSource = form === 'replacement' ? { ...target, layers: target.layers.map(sourceLayer => sourceLayer.parentId === null ? { ...sourceLayer, visible: false } : sourceLayer) } : target;
        const draft = { ...addLayer(hiddenSource, layer), revision: target.revision };
        const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
        const dispose = () => {
          try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* A refused provisional resource must not publish. */ }
        };
        const installInitial = () => {
          const live = useEditorStore.getState();
          const bridge = live.resourceBridge;
          const installPixels = bridge?.installLayerPixelsChecked;
          if (!generalImageSignalIsLive(signal) || bridge !== initialBridge || !installPixels
            || capturedDocuments.get(binding) !== target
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
        if (!generalImageSignalIsLive(signal)) { dispose(); return Object.freeze({ status: 'cancelled' as const }); }
        if (!generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) { dispose(); return Object.freeze({ status: 'stale' as const }); }
        const label = 'Keep general image candidate';
        try {
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            label, target, draft, redo, () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id), undefined, candidate.byteLength,
          );
          const published = useEditorStore.getState();
          const command = published.history.undoStack[published.history.undoStack.length - 1];
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command?.label === label && !historyBefore.undoStack.includes(command)
            && published.document.layers.some(publishedLayer => publishedLayer.id === layer.id)) return Object.freeze({ status: 'published' as const, historyEntryId: `general-image-${witness.revision}`, layerId: layer.id, form, binding, sourceKey: null });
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
