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
