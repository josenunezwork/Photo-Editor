import { useMemo } from 'react';

import type { AutomationRuntime } from '@/lib/automation/runtime';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasActions,
  type AutomationDocumentMutationAuthority,
} from '@/ui/canvas/CanvasActionsContext';

function documentMutationOptions(authority?: AutomationDocumentMutationAuthority) {
  if (!authority) return undefined;
  authority.assertActive();
  return { isolationToken: authority.isolationToken };
}

/**
 * Connects automation recipes to the current editor without capturing document
 * metadata in a render. The name and presence checks intentionally read the
 * store when a recipe runs, so a memoized runtime always sees the active tab.
 */
export function useAutomationRuntime(): AutomationRuntime {
  const actions = useCanvasActions();
  const applyLookPreset = useEditorStore((state) => state.applyPreset);
  const applyCapturedLookPreset = useEditorStore((state) => state.applyPresetDefinition);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);

  return useMemo<AutomationRuntime>(() => ({
    actions,
    editor: {
      addTextLayer: (request, authority) => addTextLayer(request, documentMutationOptions(authority)),
      applyLayerStylePreset: (presetId, authority) => applyLayerStylePreset(presetId, documentMutationOptions(authority)),
      applyLookPreset: (presetId, authority) => applyLookPreset(presetId, documentMutationOptions(authority)),
      applyCapturedLookPreset: (preset, authority) => applyCapturedLookPreset(preset, documentMutationOptions(authority)),
      applyTextStylePreset: (presetId, authority) => applyTextStylePreset(presetId, documentMutationOptions(authority)),
      getDocumentWitness: () => {
        const document = useEditorStore.getState().document;
        return document ? { documentId: document.id, revision: document.revision } : null;
      },
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      hasDocument: () => useEditorStore.getState().document !== null,
      measureAdaptiveTarget: () => {
        const document = useEditorStore.getState().document;
        const layer = document?.layers.find((entry) => entry.id === document.activeLayerId);
        if (!layer) return null;
        return { 'opacity-basis-points': Math.round(layer.opacity * 10_000), 'visibility-basis-points': layer.visible ? 10_000 : 0 };
      },
      applyAdaptiveDecision: (decision, authority) => {
        authority?.assertActive();
        const before = useEditorStore.getState().document;
        const layer = before?.layers.find((entry) => entry.id === before.activeLayerId);
        if (!before || !layer || layer.locked) return false;
        let layers = before.layers;
        for (const entry of decision) {
          if (entry.operation === 'set-layer-opacity') {
            const value = entry.params.opacityBps;
            if (!Number.isInteger(value) || value < 0 || value > 10_000) return false;
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, opacity: value / 10_000 } : candidate);
          } else if (entry.operation === 'set-layer-visibility') {
            const value = entry.params.visibleBps;
            if (value !== 0 && value !== 10_000) return false;
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, visible: value === 10_000 } : candidate);
          } else {
            const index = entry.params.effectIndex; const enabled = entry.params.enabledBps;
            if (!Number.isInteger(index) || index < 0 || index >= layer.effects.length || (enabled !== 0 && enabled !== 10_000)) return false;
            layers = layers.map((candidate) => candidate.id === layer.id ? { ...candidate, effects: candidate.effects.map((effect, effectIndex) => effectIndex === index ? { ...effect, enabled: enabled === 10_000 } : effect) } : candidate);
          }
        }
        const after = { ...before, layers };
        // A successful adaptive receipt is a genuine semantic mutation. A
        // no-op is not an applied treatment and must never earn an N→N+1
        // witness or proceed to export.
        if (after === before || JSON.stringify(after.layers) === JSON.stringify(before.layers)) return false;
        const witness = useEditorStore.getState().commitDocumentChange(
          'Apply Adaptive Batch Treatment',
          before,
          after,
          authority ? { isolationToken: authority.isolationToken } : undefined,
        );
        return witness !== null && witness.documentId === before.id && witness.revision === before.revision + 1;
      },
      setBackgroundColor,
      setForegroundColor,
    },
  }), [
    actions,
    addTextLayer,
    applyLayerStylePreset,
    applyLookPreset,
    applyCapturedLookPreset,
    applyTextStylePreset,
    setBackgroundColor,
    setForegroundColor,
  ]);
}
